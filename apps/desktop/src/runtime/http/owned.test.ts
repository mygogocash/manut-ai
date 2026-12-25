// A shop the person owns, whole, on the connected runtime (docs/runtime-adapter.md, "A shop the person owns"): its tasks,
// threads and history from its task list, read with its own owner session, with its schedules and attention items; its team as `GET /v1/routines` says it; Mission
// Control's jobs and activity log from its tasks and their runs; and the owner's everyday writes, pausing and resuming a
// routine and Pause everyone, each through apps/api's routines routes with that shop's session and nothing else. A shop
// the person helps at stays its asks only, and every other write stays "not yet".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { createStore } from "../../state/store";
import { ShopCache, decodeCached } from "./cache";
import { HttpHost, POLL_MS } from "./host";
import { HttpRuntime } from "./index";
import { PROPOSE_WAIT_MS } from "./routineWords";
import { ApiSession } from "./session";
import {
  approvalJson,
  attentionJson,
  fakeApi,
  iso,
  memoryCacheStore,
  memoryVault,
  nightReplyJson,
  openedFile,
  ORIGIN,
  replyDetail,
  routineJson,
  scheduleJson,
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
/** What the fake API's clock says; a test moves it to cross an approval's expiry. */
let served = NOW;
const OWNER_A = shopToken(SHOP_A.id, "owner");

/** Northlight Studio's work: Nam's reply draft (done, ฿0.38), Pim's post being written now, Ton's summary that failed on the
 *  budget; Ton's morning brief and Pim's weekly post as routines, each with its clock in the schedule object, and one
 *  schedule of the shop's own; one attention item. */
function work(over: Partial<ShopWorkJson> = {}): Partial<ShopWorkJson> {
  return {
    tasks: [
      workerTaskJson({ id: "worker-task-nam", member: "nam", claimedAt: T0 + 60_000, draft: "Thank you! Your parcel left this morning." }),
      workerTaskJson({ id: "worker-task-pim", member: "pim", job: "post", title: "A post", claimedAt: NOW - 30_000, finishedAt: null, draft: null }),
      workerTaskJson({ id: "worker-task-ton", member: "ton", job: "daily_summary", title: "Sales summary for 2026-11-22", claimedAt: T0 + 120_000, outcome: "failed", reason: "budget", draft: null, costSatang: 0, tokens: 0 }),
    ],
    schedules: [
      // the routines' clocks, which name their routine: the routine says them, so they are not listed again
      scheduleJson({ id: "clock-brief", name: "Morning brief", routineId: "rt-0001-brief" }),
      scheduleJson({ id: "clock-post", name: "Weekly post", routineId: "rt-0002-post" }),
      scheduleJson({ id: "sched-own", name: "Stock check", prompt: "Count the jasmine candles", hour: 18, minute: 0, weekdays: [1, 2, 3, 4, 5, 6, 7] }),
    ],
    attention: [attentionJson()],
    team: { paused: false, since: null, members: ["ton", "pim", "nam"] },
    routines: [
      routineJson(),
      routineJson({ id: "rt-0002-post", name: "Weekly post", action: "send", asksFirst: true, member: "pim", trigger: { kind: "weekly", weekdays: [1], at: "10:00" }, when: "Every Monday at 10:00" }),
      routineJson({ id: "rt-0003-books", name: "The books", action: "send", asksFirst: true, member: "ton", trigger: { kind: "monthly", day: "last", at: "18:00" }, when: "On the last day of the month at 18:00", paused: true, next: null }),
    ],
    ...over,
  };
}

async function opened(over: Partial<ShopWorkJson> = {}, list = [SHOP_A, SHOP_B], more: Record<string, Partial<ShopWorkJson>> = {}) {
  const api = fakeApi();
  const shops = serveShops(
    api,
    list,
    {
      [SHOP_A.id]: [approvalJson({ id: "a-reply", taskId: "task-reply", createdAt: T0 + 100_000, detail: replyDetail("a-reply", "We open at nine.") })],
      [SHOP_B.id]: [approvalJson({ id: "b-reply", createdAt: T0 + 200_000, detail: replyDetail("b-reply", "Yes, we deliver.") })],
    },
    () => served,
    { [SHOP_A.id]: work(over), ...more },
  );
  const disk = memoryCacheStore();
  const cache = new ShopCache(disk);
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const host = new HttpHost({ session, cache });
  const rt = new HttpRuntime(host);
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, shops, disk, host, rt, req };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);

/** What was sent beyond the reads: every request that is not a GET. */
const writes = (api: ReturnType<typeof fakeApi>) => api.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.path, c.bearer, c.body]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  served = NOW;
  setLang("en");
  // the kept read is sealed, and Node's Web Crypto finishes on its thread pool, which the fake clock never waits for
  useMicrotaskCrypto();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what an owner's shop session reads", () => {
  it("reads the shop's tasks, routines, schedules and attention items with its own owner session, and a helped shop's asks only", async () => {
    const { api } = await opened();
    for (const path of ["/v1/tasks", "/v1/routines", "/v1/schedules", "/v1/inbound/attention"]) expect(api.to("GET", path).map((c) => c.bearer), path).toEqual([OWNER_A]);
    // the newest tasks, a page of the most the list gives; never the export, which holds every task's whole history
    expect(api.to("GET", "/v1/tasks").map((c) => c.url)).toEqual([`${ORIGIN}/v1/tasks?limit=25`]);
    expect(api.to("GET", "/v1/tenant/export")).toEqual([]);
    expect(writes(api).every(([, path]) => path === "/v1/shops/session")).toBe(true);
  });

  it("shows the owned shop's tasks as Manut's threads, with what a member drafted in the task's notes", async () => {
    const { req } = await opened();
    const { threads } = await req("thread.list", { bot: "buddy" });
    expect(threads.map((r: { thread: string }) => r.thread).sort()).toEqual(["worker-task-nam", "worker-task-pim", "worker-task-ton"]);
    // Pim's run can still act, so the row says the work is going on, although the task itself stays a draft
    expect(threads.find((r: { thread: string }) => r.thread === "worker-task-pim").running).toBe(true);
    const opened_ = await req("thread.open", { bot: "buddy", thread: "worker-task-nam" });
    const draft = opened_.messages.find((m: { id: string }) => m.id === "worker-task-nam:draft");
    expect(draft.text).toBe(t("rt.taskDraft", { who: "Nam", text: "Thank you! Your parcel left this morning." }));
    expect(draft.text).toContain("Nothing was sent");
    // the draft's row names its job, so the answer carries the card that opens it in the canvas beside the chat (item 325)
    // and names Nam as the writer, since the thread itself is Manut's
    expect(draft.job).toEqual({ id: "worker-task-nam", draft: true, who: "Nam" });
    expect(opened_.messages.filter((m: { job?: unknown }) => m.job)).toHaveLength(1);
    // a member has no threads of their own: every task is Buddy's, once
    expect((await req("thread.list", { bot: "nam" })).threads).toEqual([]);
  });

  it("shows the shop's attention items in Manut's chat, and a member's chat empty", async () => {
    const { req } = await opened();
    const buddy = await req("chat.open", { bot: "buddy" });
    expect(buddy.messages.map((m: { id: string }) => m.id)).toEqual(["attention:att-1"]);
    const nam = await req("chat.open", { bot: "nam" });
    expect(nam).toMatchObject({ session_id: "main-nam", messages: [], running: false });
  });
});

describe("the team, as the API knows it", () => {
  it("lists Manut, then the members the shop has on in the roster's order, each with what they do", async () => {
    const { req } = await opened();
    const { bots } = await req("bots.list", {});
    expect(bots.map((b: { name: string; display_name: string }) => [b.name, b.display_name])).toEqual([
      ["buddy", "Manut"],
      ["nam", "Nam"],
      ["pim", "Pim"],
      ["ton", "Ton"],
    ]);
    expect(bots[1].description).toBe(t("onb.team.sales"));
    expect(bots[0].is_default).toBe(true);
    // Pim is writing the post now; Nam finished; Ton's run failed
    expect(bots.map((b: { name: string; running: boolean }) => [b.name, b.running])).toEqual([
      ["buddy", false],
      ["nam", false],
      ["pim", true],
      ["ton", false],
    ]);
    expect(bots.some((b: { paused?: boolean }) => b.paused)).toBe(false);
  });

  it("lists only the members the shop has on, and holds each of them but Manut while everyone is paused", async () => {
    const { req } = await opened({ team: { paused: true, since: iso(NOW - 60_000), members: ["pim"] } });
    const { bots } = await req("bots.list", {});
    expect(bots.map((b: { name: string; paused?: boolean }) => [b.name, b.paused ?? false])).toEqual([
      ["buddy", false],
      ["pim", true],
    ]);
    // a member the shop does not have on is no member here
    expect(await refusal(req("chat.open", { bot: "nam" }))).toMatchObject({ code: "unknown_bot" });
  });

  it("shows Manut alone while the person views a shop they help at, whose team is its owner's", async () => {
    const { req } = await opened();
    await req("shops.switch", { shop: SHOP_B.id });
    expect((await req("bots.list", {})).bots.map((b: { name: string }) => b.name)).toEqual(["buddy"]);
    expect((await req("thread.list", { bot: "buddy" })).threads).toEqual([]);
    expect((await req("jobs.list", {})).jobs).toEqual([]);
    // the team is its owner's to see, so the routines say so in place of a list
    expect(await refusal(req("routine.list", {}))).toEqual({ code: "owner_only", message: t("rt.ownerOnly", { owner: "Noi", shop: "Ran Pa Noi" }) });
    expect(await refusal(req("team.state", {}))).toEqual({ code: "owner_only", message: t("rt.ownerOnly", { owner: "Noi", shop: "Ran Pa Noi" }) });
  });
});

describe("the team's routines", () => {
  it("lists the routines first, in the API's words, then the shop's own schedules, and never a routine's clock", async () => {
    const { req } = await opened();
    const { shop, routines } = await req("routine.list", {});
    // the list says the shop it was read for, which every change names
    expect(shop).toBe(SHOP_A.id);
    expect(routines.map((r: { id: string }) => r.id)).toEqual(["rt-0001-brief", "rt-0002-post", "rt-0003-books", "sched-own"]);
    expect(routines[0]).toEqual({ id: "rt-0001-brief", name: "Morning brief", when: "Every day at 08:00", action: "brief", asksFirst: false, enabled: true, next: (T0 + 7 * 3600_000) / 1000, timeZone: "Asia/Bangkok", removable: true, nightReplies: null, nightRepliesAllowable: false, nightWindow: null, lastRun: null, recentRuns: [], member: "ton", pausedReason: null, pausedWithEveryone: false, waitingForYou: false, allowanceOffer: false });
    expect(routines[2]).toMatchObject({ id: "rt-0003-books", enabled: false, next: null, asksFirst: true, action: "send", removable: true });
    // the shop's own schedule says nothing about the work, as before, and is shown and never changed
    expect(routines[3]).toMatchObject({ id: "sched-own", action: null, asksFirst: null, removable: false });
  });

  it("shows each member's routines on their Schedule tab, and the shop's own schedules on Manut's", async () => {
    const { req } = await opened();
    const ton = (await req("routines.list", { bot: "ton" })).routines;
    expect(ton.map((r: { id: string; schedule: string; enabled: boolean }) => [r.id, r.schedule, r.enabled])).toEqual([
      ["rt-0001-brief", "0 8 * * *", true],
      // a timing cron cannot say in the app's words is the API's own words
      ["rt-0003-books", "On the last day of the month at 18:00", false],
    ]);
    expect((await req("routines.list", { bot: "pim" })).routines.map((r: { schedule: string }) => r.schedule)).toEqual(["0 10 * * 1"]);
    // a team routine says the zone its time is in, which the Schedule tab and the Automations page name when it is not the computer's
    expect((await req("routines.list", { bot: "pim" })).routines.map((r: { time_zone?: string }) => r.time_zone)).toEqual(["Asia/Bangkok"]);
    expect((await req("routines.list", { bot: "buddy" })).routines.map((r: { id: string }) => r.id)).toEqual(["sched-own"]);
    const automations = (await req("automations.list", {})).automations;
    expect(automations.map((a: { id: string; bot: string; paused: boolean }) => [a.id, a.bot, a.paused])).toEqual([
      ["sched-own", "buddy", false],
      ["rt-0001-brief", "ton", false],
      ["rt-0002-post", "pim", false],
      ["rt-0003-books", "ton", true],
    ]);
  });
});

describe("Mission Control", () => {
  it("lists each task as a job of the member whose run has it, where it stands, newest moved first", async () => {
    const { req } = await opened();
    const { jobs } = await req("jobs.list", {});
    expect(jobs.map((j: { id: string; bot: string; stage: string }) => [j.id, j.bot, j.stage])).toEqual([
      ["worker-task-pim", "pim", "working"],
      ["worker-task-ton", "ton", "failed"],
      ["worker-task-nam", "nam", "drafted"],
    ]);
  });

  it("opens a job whole: its goal, its draft, what its run cost and how long it took, and its trace", async () => {
    const { req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-nam" });
    expect(job).toMatchObject({
      id: "worker-task-nam",
      bot: "nam",
      stage: "drafted",
      goal: "Draft a reply to a customer's message for the owner to read.",
      summary: "Thank you! Your parcel left this morning.",
      draft: "Thank you! Your parcel left this morning.",
      recipients: [],
      costSatang: 38,
      tookSeconds: 4,
    });
    expect(job.steps.map((s: { stage: string }) => s.stage)).toEqual(["working", "drafted"]);
    expect(job.trace).toEqual([{ tool: "nam · claude-haiku-5-5", found: "done", ms: 4_000, costSatang: 38, tokens: 640, result: "pass" }]);
    const failed = await req("jobs.get", { job: "worker-task-ton" });
    expect(failed.trace[0]).toMatchObject({ found: t("job.reason.budget"), result: "fail" });
    expect(await refusal(req("jobs.get", { job: "worker-task-none" }))).toMatchObject({ code: "not_found" });
  });

  it("logs each draft a member wrote as drafted, a reply's words private, and claims no span it does not keep", async () => {
    const { req } = await opened();
    const { events, keptMonths } = await req("activity.list", {});
    expect(keptMonths).toBeNull();
    expect(events.map((e: { id: string; who: string; status: string; kind: string }) => [e.id, e.who, e.status, e.kind])).toEqual([["worker-task-nam:draft", "nam", "drafted", "msg"]]);
    expect(events[0]).toMatchObject({ title: t("rt.ev.draft", { who: "Nam" }), where: t("rt.ev.app"), text: { body: "Thank you! Your parcel left this morning.", private: true } });
  });

  it("logs a page Pim kept as a post and a price list Ton kept as money (item 237q3)", async () => {
    const { req } = await opened({ tasks: [
      workerTaskJson({ id: "worker-task-page", member: "pim", job: "page", title: "A page", claimedAt: T0 + 60_000,
        draft: "The page \"hours\" is kept privately in the Library. Nothing was published or sent." }),
      workerTaskJson({ id: "worker-task-prices", member: "ton", job: "price_sheet", title: "A price list", claimedAt: T0 + 70_000,
        draft: "The price list \"candles\" is kept privately in the Library. Nothing was published or sent." }),
    ] });
    const { events } = await req("activity.list", {});
    expect(events.map((e: { id: string; kind: string; text: { private: boolean } }) => [e.id, e.kind, e.text.private])).toEqual([
      ["worker-task-prices:draft", "money", false],
      ["worker-task-page:draft", "post", false],
    ]);
  });

  it("says the team's state as the API's pause holds it: routines only, the jobs running now going on", async () => {
    const { req } = await opened();
    expect(await req("team.state", {})).toEqual({
      paused: false,
      since: null,
      members: ["nam", "pim", "ton"],
      routines: 2,
      running: [{ id: "worker-task-pim", title: "A post", bot: "pim", out: null }],
      holds: "routines",
      templates: [],
      pausedMembers: {},
    });
  });

  it("says a pause stops jobs at their next safe point when the API says so, and marks a job whose request waits", async () => {
    const running = workerTaskJson({ id: "task-reply", member: "nam", claimedAt: NOW - 20_000, finishedAt: null, draft: null });
    const { req } = await opened({
      tasks: [...(work().tasks ?? []), running],
      team: { paused: false, since: null, members: ["ton", "pim", "nam"], jobs: "safe_point" },
    });
    const state = await req("team.state", {});
    expect(state.holds).toBe("jobs");
    // Pim's post goes on to its next safe point; Nam's reply has a request in Needs you, which a pause never cancels
    expect(state.running).toEqual([
      { id: "worker-task-pim", title: "A post", bot: "pim", out: null },
      { id: "task-reply", title: expect.any(String), bot: "nam", out: null, waiting: true },
    ]);
  });
});

describe("choosing the team (item 237e)", () => {
  it("offers the members not on the team, and adds one through POST /v1/team/add with exactly { member }", async () => {
    const { api, req } = await opened({ team: { paused: false, since: null, members: [] } });
    expect(await req("team.state", {})).toMatchObject({ members: [], templates: ["nam", "pim", "ton"] });
    // only Buddy, who leads, until the owner adds someone
    expect((await req("bots.list", {})).bots.map((b: { name: string }) => b.name)).toEqual(["buddy"]);
    const added = await req("team.add", { member: "pim" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/team/add", OWNER_A, { member: "pim", expectedShop: SHOP_A.id }]);
    expect(added).toMatchObject({ members: ["pim"], templates: ["nam", "ton"] });
    expect((await req("bots.list", {})).bots.map((b: { name: string }) => b.name)).toEqual(["buddy", "pim"]);
  });

  it("refuses here, sending nothing, a member who is no template or is already on, and a helper's change", async () => {
    const { api, req } = await opened({ team: { paused: false, since: null, members: ["nam"] } });
    const before = writes(api).length;
    for (const member of ["kit", "buddy", "nam", 7]) expect(await refusal(req("team.add", { member })), String(member)).toMatchObject({ code: "not_found" });
    expect(await refusal(req("team.removal", { member: "ton" }))).toMatchObject({ code: "not_found" });
    expect(await refusal(req("team.remove", { member: "nam", approval: "made-up" }))).toMatchObject({ code: "approval_required" });
    await req("shops.switch", { shop: SHOP_B.id });
    expect(await refusal(req("team.add", { member: "ton" }))).toMatchObject({ code: "owner_only" });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("removes a member only through the shared removal approval: opened for that member, settled once, consumed by the removal", async () => {
    const { api, req } = await opened();
    const approval = await req("team.removal", { member: "ton" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/team/removal", OWNER_A, { member: "ton", expectedShop: SHOP_A.id }]);
    // without the owner's yes nothing is sent
    expect(await refusal(req("team.remove", { member: "ton", approval: approval.id }))).toMatchObject({ code: "approval_required" });
    await req("team.removalDecision", { approval, approve: true });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/team/removal/decision", OWNER_A, { approval: approval.id, seenRevision: approval.revision, approve: true, expectedShop: SHOP_A.id }]);
    // the yes is for Ton alone
    expect(await refusal(req("team.remove", { member: "nam", approval: approval.id }))).toMatchObject({ code: "approval_required" });
    const after = await req("team.remove", { member: "ton", approval: approval.id });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/team/remove", OWNER_A, { member: "ton", approval: approval.id, expectedShop: SHOP_A.id }]);
    expect(after).toMatchObject({ members: ["nam", "pim"], templates: ["ton"] });
    // consumed: the same approval removes nothing again
    expect(await refusal(req("team.remove", { member: "ton", approval: approval.id }))).toMatchObject({ code: "not_found" });
  });

  it("refuses a removal whose approval passed its ten minutes, as the API does, and removes nobody", async () => {
    const { api, req } = await opened();
    const approval = await req("team.removal", { member: "pim" });
    await req("team.removalDecision", { approval, approve: true });
    served += 600_001;
    expect(await refusal(req("team.remove", { member: "pim", approval: approval.id }))).toMatchObject({ code: "approval_expired" });
    // the desktop stops it first; the fixture must answer the same if a stale client sent it anyway
    const sent = await api.fetch(`${ORIGIN}/v1/team/remove`, { method: "POST", headers: { authorization: `Bearer ${OWNER_A}`, "content-type": "application/json" },
      body: JSON.stringify({ member: "pim", approval: approval.id }) });
    expect(sent.status).toBe(410);
    expect(JSON.parse(await sent.text())).toEqual({ error: "approval_expired" });
    expect(await req("team.state", {})).toMatchObject({ members: ["nam", "pim", "ton"] });
  });

  it("keeps the member on a no", async () => {
    const { api, req } = await opened();
    const approval = await req("team.removal", { member: "pim" });
    await req("team.removalDecision", { approval, approve: false });
    const before = writes(api).length;
    expect(await refusal(req("team.remove", { member: "pim", approval: approval.id }))).toMatchObject({ code: "approval_required" });
    expect(writes(api).slice(before)).toEqual([]);
    expect(await req("team.state", {})).toMatchObject({ members: ["nam", "pim", "ton"] });
  });

  it("refuses team ops naming another workspace with shop_moved and sends nothing (item 327b)", async () => {
    const { api, req } = await opened();
    const before = writes(api).length;
    expect(await refusal(req("team.pause", { shop: SHOP_B.id }))).toMatchObject({ code: "shop_moved" });
    expect(await refusal(req("team.add", { member: "pim", shop: SHOP_B.id }))).toMatchObject({ code: "shop_moved" });
    expect(await refusal(req("team.pauseMember", { member: "pim", shop: SHOP_B.id }))).toMatchObject({ code: "shop_moved" });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("handles idempotent addId replays vs other-device races and member_limit refusals (item 327b)", async () => {
    const { api, req } = await opened({ team: { paused: false, since: null, members: [], memberLimit: 1 } as never });
    expect(await req("team.state", {})).toMatchObject({ memberLimit: 1 });
    const first = await req("team.add", { member: "pim", addId: "attempt-1234" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/team/add", OWNER_A, { member: "pim", expectedShop: SHOP_A.id, addId: "attempt-1234" }]);
    expect(first).toMatchObject({ members: ["pim"] });
    // Exact same addId replay succeeds idempotently even though pim is now listed locally.
    const replay = await req("team.add", { member: "pim", addId: "attempt-1234" });
    expect(replay).toMatchObject({ members: ["pim"], alreadyAddedByThisRequest: true });
    // Different addId on the same member reports already_on (another device won).
    expect(await refusal(req("team.add", { member: "pim", addId: "attempt-9999" }))).toMatchObject({ code: "already_on" });
    // Adding a second distinct member hits member_limit.
    expect(await refusal(req("team.add", { member: "nam", addId: "attempt-nam1" }))).toMatchObject({ code: "member_limit" });
  });
});

// Item 381a: a request is raised in Manut's chat and says which member asks, so it can wait on that member's row. The id goes with the team.
describe("who asks", () => {
  it("names the member by id while the team lists them, and tells the ask again without it once they are gone", async () => {
    const { shops, rt } = await opened({ tasks: [workerTaskJson({ id: "task-reply", member: "nam" })] });
    const seen: { event: string; request_id?: string; member?: string; member_id?: string }[] = [];
    rt.onAny((ev) => seen.push(ev));
    await rt.request("chat.open", { bot: "buddy" });
    await vi.advanceTimersByTimeAsync(5);
    const mine = () => seen.filter((e) => e.event === "approval.request" && e.request_id?.endsWith("/a-reply@1"));
    expect(mine()).toEqual([expect.objectContaining({ member: "Nam", member_id: "nam" })]);
    // the shop the person helps at lists no team here, so its request names nobody
    expect(seen.find((e) => e.request_id?.endsWith("/b-reply@1"))).not.toHaveProperty("member_id");
    seen.length = 0;
    shops.work[SHOP_A.id].team = { paused: false, since: null, members: ["ton", "pim"] };
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(mine()).toHaveLength(1);
    expect(mine()[0]).toMatchObject({ member: "Nam" });
    expect(mine()[0]).not.toHaveProperty("member_id");
    // nothing moved since, so nothing is told again
    seen.length = 0;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(mine()).toEqual([]);
  });
});

describe("the owner's everyday writes", () => {
  it("pauses everyone through POST /v1/team/pause with exactly {} and the shop's own session, and shows it at once", async () => {
    const { api, req } = await opened();
    const before = writes(api).length;
    const state = await req("team.pause", {});
    expect(writes(api).slice(before)).toEqual([["POST", "/v1/team/pause", OWNER_A, { expectedShop: SHOP_A.id }]]);
    expect(state).toMatchObject({ paused: true, since: NOW / 1000, members: ["nam", "pim", "ton"], holds: "routines" });
    expect((await req("bots.list", {})).bots.filter((b: { paused?: boolean }) => b.paused).map((b: { name: string }) => b.name)).toEqual(["nam", "pim", "ton"]);
    await vi.advanceTimersByTimeAsync(5);
    // the shop is read again after the change
    expect(api.to("GET", "/v1/routines").length).toBeGreaterThan(1);
    const resumed = await req("team.resume", {});
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/team/resume", OWNER_A, { expectedShop: SHOP_A.id }]);
    expect(resumed).toMatchObject({ paused: false, since: null });
  });

  it("pauses one member through POST /v1/team/member/pause with exactly { member }, holds only that member, and resumes it", async () => {
    const { api, req } = await opened();
    expect(await req("team.state", {})).toMatchObject({ pausedMembers: {} });
    const before = writes(api).length;
    const state = await req("team.pauseMember", { member: "pim" });
    expect(writes(api).slice(before)).toEqual([["POST", "/v1/team/member/pause", OWNER_A, { member: "pim", expectedShop: SHOP_A.id }]]);
    expect(state).toMatchObject({ paused: false, pausedMembers: { pim: NOW / 1000 }, holds: "routines" });
    expect((await req("bots.list", {})).bots.map((b: { name: string; paused?: boolean }) => [b.name, b.paused ?? false])).toEqual([
      ["buddy", false], ["nam", false], ["pim", true], ["ton", false],
    ]);
    // A read from the API later says the same: the pause is the API's, not this computer's.
    await vi.advanceTimersByTimeAsync(5);
    expect(await req("team.state", {})).toMatchObject({ pausedMembers: { pim: NOW / 1000 } });
    const resumed = await req("team.resumeMember", { member: "pim" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/team/member/resume", OWNER_A, { member: "pim", expectedShop: SHOP_A.id }]);
    expect(resumed).toMatchObject({ pausedMembers: {} });
    expect((await req("bots.list", {})).bots.some((b: { paused?: boolean }) => b.paused)).toBe(false);
  });

  // CodeRabbit on #546: Pause Nam, then Pause Pim while Nam's answer is delayed. Pim's answer holds both; Nam's, arriving last, holds Nam alone
  // and must not replace it in what every page and the banner read.
  it("does not let a member's delayed answer replace the team a later change already showed", async () => {
    const { api, req } = await opened();
    const delayed = api.hold("POST", "/v1/team/member/pause", (r) => (r.body as { member?: string }).member === "nam");
    const nam = req("team.pauseMember", { member: "nam" });
    const pim = await req("team.pauseMember", { member: "pim" });
    expect(Object.keys(pim.pausedMembers).sort()).toEqual(["nam", "pim"]);
    delayed.release();
    const late = await nam;
    // the late answer says the team as it stands now, not Nam's moment
    expect(Object.keys(late.pausedMembers).sort()).toEqual(["nam", "pim"]);
    expect(Object.keys((await req("team.state", {})).pausedMembers).sort()).toEqual(["nam", "pim"]);
    expect((await req("bots.list", {})).bots.filter((b: { paused?: boolean }) => b.paused).map((b: { name: string }) => b.name)).toEqual(["nam", "pim"]);
  });

  // CodeRabbit on #613: with every member already held alone, Pause everyone changes no member's flag, so only the team's own state moves.
  // The page's Resume everyone control reads that state, so the change must still be told.
  it("tells the pages when only the team's own Pause everyone changes", async () => {
    const held = { nam: new Date(NOW).toISOString(), pim: new Date(NOW).toISOString(), ton: new Date(NOW).toISOString() };
    const { rt, req } = await opened({ team: { paused: false, since: null, members: ["nam", "pim", "ton"], pausedMembers: held } });
    const seen: string[] = [];
    rt.onAny((ev) => seen.push(ev.event));
    expect((await req("team.pause", {})).paused).toBe(true);
    expect(seen.filter((e) => e === "bots.update")).toHaveLength(1);
  });

  it("refuses here, sending nothing, a pause of Manut, of a member not on the team, and a helper's", async () => {
    const { api, req } = await opened({ team: { paused: false, since: null, members: ["nam"] } });
    const before = writes(api).length;
    for (const member of ["buddy", "kit", "ton", 7]) {
      expect(await refusal(req("team.pauseMember", { member })), String(member)).toMatchObject({ code: "not_found" });
      expect(await refusal(req("team.resumeMember", { member })), String(member)).toMatchObject({ code: "not_found" });
    }
    await req("shops.switch", { shop: SHOP_B.id });
    expect(await refusal(req("team.pauseMember", { member: "nam" }))).toMatchObject({ code: "owner_only" });
    expect(writes(api).slice(before).filter(([, path]) => String(path).startsWith("/v1/team"))).toEqual([]);
  });

  it("stops a running job through POST /v1/jobs/stop with exactly { taskId } and the shop's own session, and reads the shop again", async () => {
    const { api, req } = await opened();
    api.on("POST", "/v1/jobs/stop", { status: 200, json: { taskId: "worker-task-pim", attemptId: "a-1", superseded: 0 } });
    const reads = api.to("GET", "/v1/tasks").length;
    expect(await req("jobs.stop", { job: "worker-task-pim" })).toEqual({ job: "worker-task-pim", already: false });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/jobs/stop", OWNER_A, { taskId: "worker-task-pim" }]);
    // the read after the stop is waited for, so the job the screen reads next is the one the API now holds
    expect(api.to("GET", "/v1/tasks").length).toBeGreaterThan(reads);
  });

  it("says `already` when the API answers not_running, and sends a task the read does not list nowhere", async () => {
    const { api, req } = await opened();
    api.on("POST", "/v1/jobs/stop", { status: 409, json: { error: "not_running" } });
    expect(await req("jobs.stop", { job: "worker-task-nam" })).toEqual({ job: "worker-task-nam", already: true });
    const before = writes(api).length;
    expect(await refusal(req("jobs.stop", { job: "task-nobody-has" }))).toMatchObject({ code: "not_found" });
    expect(await refusal(req("jobs.stop", { job: 7 }))).toMatchObject({ code: "not_found" });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("says the API's other refusals and a missing reply in words, never as a stop, and an answer that names another task is none", async () => {
    const { api, req } = await opened();
    api.on("POST", "/v1/jobs/stop", { status: 503, json: { error: "task_unavailable" } });
    expect(await refusal(req("jobs.stop", { job: "worker-task-pim" }))).toEqual({ code: "unavailable", message: t("rt.change.noReply") });
    api.on("POST", "/v1/jobs/stop", { status: 404, json: { error: "not_found" } });
    expect(await refusal(req("jobs.stop", { job: "worker-task-pim" }))).toMatchObject({ code: "not_found" });
    api.on("POST", "/v1/jobs/stop", { status: 200, json: { taskId: "worker-task-nam" } });
    expect(await refusal(req("jobs.stop", { job: "worker-task-pim" }))).toEqual({ code: "unavailable", message: t("rt.change.unreadable") });
  });

  it("waits for the read that follows even when the stop's answer cannot be read, so the next job read is the fresh one", async () => {
    const { api, req } = await opened();
    api.on("POST", "/v1/jobs/stop", { status: 200, json: { taskId: "worker-task-nam" } });
    const reads = api.to("GET", "/v1/tasks").length;
    expect(await refusal(req("jobs.stop", { job: "worker-task-pim" }))).toMatchObject({ code: "unavailable" });
    // no timer is advanced: the read was finished before the refusal was thrown
    expect(api.to("GET", "/v1/tasks").length).toBeGreaterThan(reads);
  });

  it("answers Stop on a task's thread as the job's stop, and `{}` in Buddy's chat with nothing sent", async () => {
    const { api, req } = await opened();
    api.on("POST", "/v1/jobs/stop", { status: 200, json: { taskId: "worker-task-pim", attemptId: "a-1", superseded: 1 } });
    expect(await req("chat.interrupt", { bot: "buddy", session: "worker-task-pim" })).toEqual({});
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/jobs/stop", OWNER_A, { taskId: "worker-task-pim" }]);
    // a task that had already stopped is still a thread that was told to stop
    api.on("POST", "/v1/jobs/stop", { status: 409, json: { error: "not_running" } });
    expect(await req("chat.interrupt", { bot: "buddy", session: "worker-task-nam" })).toEqual({});
    const before = writes(api).length;
    expect(await req("chat.interrupt", { bot: "buddy" })).toEqual({});
    expect(await req("chat.interrupt", { bot: "buddy", session: "a-conversation-with-buddy" })).toEqual({});
    expect(writes(api).slice(before)).toEqual([]);
  });

  // CodeRabbit on #915: a team change answered while a routine's pause is still out must not advance the mark the routine's answer is
  // checked against, or the routine's successful answer is dropped and the list keeps showing it enabled.
  it("shows a routine's pause answered after a later team change", async () => {
    const { api, req } = await opened();
    // Every read of the routines says it is still on, as a read applied before the pause would: the member change's follow-up read of
    // the shop can land at any time, and it must not be what shows the routine paused (CodeRabbit on #953). Only the pause's own answer
    // says paused, so the assertion fails when that answer is dropped.
    api.on("GET", "/v1/routines", { status: 200, json: { tenant: SHOP_A.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [routineJson()], questions: [] } });
    const delayed = api.hold("POST", "/v1/routines/pause", (r) => (r.body as { routineId?: string }).routineId === "rt-0001-brief");
    const pause = req("routine.pause", { shop: SHOP_A.id, routine: "rt-0001-brief" });
    await req("team.pauseMember", { member: "pim" });
    delayed.release();
    await pause;
    expect((await req("routine.list", {})).routines[0]).toMatchObject({ id: "rt-0001-brief", enabled: false });
  });

  it("pauses and resumes one routine through the routines routes with exactly { routineId }", async () => {
    const { api, req } = await opened();
    const paused = await req("routine.pause", { shop: SHOP_A.id, routine: "rt-0001-brief" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/routines/pause", OWNER_A, { routineId: "rt-0001-brief" }]);
    expect(paused.routine).toMatchObject({ id: "rt-0001-brief", enabled: false, next: null });
    expect((await req("routine.list", {})).routines[0]).toMatchObject({ id: "rt-0001-brief", enabled: false });
    const resumed = await req("routine.resume", { shop: SHOP_A.id, routine: "rt-0003-books" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/routines/resume", OWNER_A, { routineId: "rt-0003-books" }]);
    expect(resumed.routine).toMatchObject({ id: "rt-0003-books", enabled: true });
    // the Automations page's pause is the same change, for a routine of the member it lists it under
    expect(await req("automations.pause", { bot: "pim", job: "rt-0002-post" })).toEqual({ job: "rt-0002-post" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/routines/pause", OWNER_A, { routineId: "rt-0002-post" }]);
  });

  it("refuses here, sending nothing, a routine the read does not list, a schedule of the shop's own, and every other write", async () => {
    const { api, req } = await opened();
    const before = writes(api).length;
    expect(await refusal(req("routine.pause", { shop: SHOP_A.id, routine: "rt-9999-none" }))).toMatchObject({ code: "not_found" });
    // a schedule that is no routine says why it cannot change, for each of the three changes (item 238c)
    for (const op of ["automations.pause", "automations.resume", "automations.remove"] as const)
      expect(await refusal(req(op, { bot: "buddy", job: "sched-own" })), op).toEqual({ code: "not_yet", message: t("rt.notRoutine") });
    // a routine's removal without the settled yes its question holds sends nothing
    expect(await refusal(req("automations.remove", { bot: "ton", job: "rt-0001-brief" }))).toMatchObject({ code: "approval_required" });
    // Buddy's chat is the API's (chat.test.ts); a member has none there, and Hermes' shape of a new job fits no routine
    for (const [op, params] of [
      ["chat.send", { bot: "nam", text: "Hello" }],
      ["automations.add", { bot: "ton", name: "Check", schedule: "every day", prompt: "Check" }],
    ] as const)
      expect(await refusal(req(op, params)), op).toEqual({ code: "not_yet", message: t("rt.notYet") });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("refuses a helper's every change to the team, sending nothing: the team is its owner's", async () => {
    const { api, req } = await opened();
    await req("shops.switch", { shop: SHOP_B.id });
    const before = writes(api).length;
    for (const op of ["team.pause", "team.resume"]) expect(await refusal(req(op, {})), op).toEqual({ code: "owner_only", message: t("rt.ownerOnly", { owner: "Noi", shop: "Ran Pa Noi" }) });
    expect(await refusal(req("routine.pause", { shop: SHOP_B.id, routine: "rt-0001-brief" }))).toMatchObject({ code: "owner_only" });
    // a job's stop is the team's too
    expect(await refusal(req("jobs.stop", { job: "worker-task-pim" }))).toMatchObject({ code: "owner_only" });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("says the API's own refusal, and what it could not tell, in words, and reads the shop again", async () => {
    const { api, req } = await opened();
    api.on("POST", "/v1/team/pause", { status: 503, json: { error: "routines_unavailable" } });
    expect(await refusal(req("team.pause", {}))).toEqual({ code: "unavailable", message: t("rt.change.noReply") });
    api.on("POST", "/v1/routines/pause", { status: 400, json: { error: "invalid_request" } });
    expect(await refusal(req("routine.pause", { shop: SHOP_A.id, routine: "rt-0001-brief" }))).toEqual({ code: "invalid_request", message: t("rt.change.refused") });
    // nothing was taken as changed
    expect((await req("bots.list", {})).bots.some((b: { paused?: boolean }) => b.paused)).toBe(false);
  });
});

describe("the owner's night replies on a reply routine", () => {
  const night = () => opened({ routines: [routineJson(), nightReplyJson()], schedules: [] });

  it("lists each routine as off by default, and as allowable only for the reply routine whose window crosses midnight", async () => {
    const { req } = await night();
    const { routines } = await req("routine.list", {});
    expect(routines.map((r: { id: string; nightReplies: unknown; nightRepliesAllowable: boolean; nightWindow: unknown }) => [r.id, r.nightReplies, r.nightRepliesAllowable, r.nightWindow])).toEqual([
      ["rt-0001-brief", null, false, null],
      ["rt-0002-night", null, true, { from: "21:00", to: "08:00" }],
    ]);
  });

  it("turns it on through POST /v1/routines/allowance with exactly { routineId, scope }, and off through .../revoke with exactly { routineId }", async () => {
    const { api, req } = await night();
    const before = writes(api).length;
    const on = await req("routine.allowNightReplies", { shop: SHOP_A.id, routine: "rt-0002-night" });
    expect(writes(api).slice(before)).toEqual([["POST", "/v1/routines/allowance", OWNER_A, { routineId: "rt-0002-night", scope: "order_status_reply" }]]);
    expect(on.routine).toMatchObject({ id: "rt-0002-night", nightReplies: { from: "21:00", to: "08:00", timeZone: "Asia/Bangkok", since: NOW / 1000 }, nightRepliesAllowable: true });
    // what the list shows next is what the API holds
    expect((await req("routine.list", {})).routines[1]).toMatchObject({ nightReplies: { from: "21:00", to: "08:00" } });
    const off = await req("routine.stopNightReplies", { shop: SHOP_A.id, routine: "rt-0002-night" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/routines/allowance/revoke", OWNER_A, { routineId: "rt-0002-night" }]);
    expect(off.routine).toMatchObject({ id: "rt-0002-night", nightReplies: null, nightRepliesAllowable: true });
  });

  it("does not let a Not now answered late put back a routine a later change already showed (CodeRabbit on #860)", async () => {
    const { api, req } = await opened({ routines: [routineJson(), nightReplyJson({ allowanceOffer: true })], schedules: [] });
    await req("routine.list", {});
    const delayed = api.hold("POST", "/v1/routines/allowance/decline");
    const decline = req("routine.declineOffer", { shop: SHOP_A.id, routine: "rt-0002-night" });
    // the owner turns it on while the Not now is on its way; that answer arrives first
    await req("routine.allowNightReplies", { shop: SHOP_A.id, routine: "rt-0002-night" });
    delayed.release();
    await decline;
    expect((await req("routine.list", {})).routines[1]).toMatchObject({ nightReplies: { from: "21:00", to: "08:00" } });
  });

  it("reads the routines anew when the Allow check asks for a fresh read, and fails it offline instead of answering from a kept one (CodeRabbit on #860)", async () => {
    const { api, req } = await opened({ routines: [routineJson(), nightReplyJson({ allowanceOffer: true })], schedules: [] });
    const reads = () => api.to("GET", "/v1/tasks").length;
    await req("routine.list", {});
    const before = reads();
    // the ordinary read is the snapshot while it is fresh; the check's is a read made now
    await req("routine.list", {});
    expect(reads()).toBe(before);
    expect((await req("routine.list", { fresh: true })).routines[1]).toMatchObject({ allowanceOffer: true });
    expect(reads()).toBeGreaterThan(before);
    api.on("GET", "/v1/shops", "offline");
    expect((await req("routine.list", {})).routines[1]).toMatchObject({ allowanceOffer: true });
    expect(await refusal(req("routine.list", { fresh: true }))).toMatchObject({ code: "offline" });
  });

  it("says the API's two refusals in words, shows nothing as on, and refuses a routine the read does not list with nothing sent", async () => {
    const { api, req } = await night();
    expect(await refusal(req("routine.allowNightReplies", { shop: SHOP_A.id, routine: "rt-0001-brief" }))).toEqual({ code: "not_a_reply_routine", message: t("routines.night.err.notReply") });
    api.on("POST", "/v1/routines/allowance", { status: 409, json: { error: "not_a_night_window" } });
    expect(await refusal(req("routine.allowNightReplies", { shop: SHOP_A.id, routine: "rt-0002-night" }))).toEqual({ code: "not_a_night_window", message: t("routines.night.err.notNight") });
    expect((await req("routine.list", {})).routines.every((r: { nightReplies: unknown }) => r.nightReplies === null)).toBe(true);
    const before = writes(api).length;
    expect(await refusal(req("routine.allowNightReplies", { shop: SHOP_A.id, routine: "rt-9999-none" }))).toMatchObject({ code: "not_found" });
    expect(await refusal(req("routine.stopNightReplies", { shop: SHOP_A.id, routine: "rt-9999-none" }))).toMatchObject({ code: "not_found" });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("reads the offer (item 237p), says Not now through .../decline with exactly { routineId }, and sends nothing for a routine the read does not list", async () => {
    const { api, req } = await opened({ routines: [routineJson(), nightReplyJson({ allowanceOffer: true })], schedules: [] });
    expect((await req("routine.list", {})).routines.map((r: { allowanceOffer: boolean }) => r.allowanceOffer)).toEqual([false, true]);
    const before = writes(api).length;
    const said = await req("routine.declineOffer", { shop: SHOP_A.id, routine: "rt-0002-night" });
    expect(writes(api).slice(before)).toEqual([["POST", "/v1/routines/allowance/decline", OWNER_A, { routineId: "rt-0002-night" }]]);
    // It grants nothing: the routine stays off, and no longer offered.
    expect(said.routine).toMatchObject({ id: "rt-0002-night", nightReplies: null, allowanceOffer: false });
    expect((await req("routine.list", {})).routines[1]).toMatchObject({ allowanceOffer: false, nightReplies: null });
    expect(await refusal(req("routine.declineOffer", { shop: SHOP_A.id, routine: "rt-9999-none" }))).toMatchObject({ code: "not_found" });
    expect(writes(api).slice(before)).toHaveLength(1);
  });

  it("refuses a helper's shop owner_only, sending nothing: a helper may decide a reply but not decide that replies need nobody", async () => {
    const { api, req } = await night();
    await req("shops.switch", { shop: SHOP_B.id });
    const before = writes(api).length;
    for (const op of ["routine.allowNightReplies", "routine.stopNightReplies", "routine.declineOffer"])
      expect(await refusal(req(op, { shop: SHOP_B.id, routine: "rt-0002-night" })), op).toMatchObject({ code: "owner_only" });
    expect(writes(api).slice(before)).toEqual([]);
  });
});

describe("a routine's last run, Run it again, and the owner's words (item 237t)", () => {
  const ran = { routineId: "rt-0001-brief", instant: new Date(T0).toISOString(), status: "failed", reason: "messages_unavailable", member: "ton", at: new Date(T0).toISOString() };

  it("keeps each routine's last run through the read: a run, never ran, and one it cannot read, told apart", async () => {
    const { req } = await opened({ routines: [routineJson({ lastRun: ran }), nightReplyJson({ lastRun: null }), routineJson({ id: "rt-0003-odd", lastRun: { status: "exploded" } }), routineJson({ id: "rt-0004-none", lastRun: undefined })], schedules: [] });
    const { routines } = await req("routine.list", {});
    expect(routines.map((r: { id: string; lastRun: unknown }) => [r.id, r.lastRun])).toEqual([
      ["rt-0001-brief", { status: "failed", at: T0 / 1000, reason: "messages_unavailable", job: null }],
      ["rt-0002-night", null],
      ["rt-0003-odd", "unknown"],
      ["rt-0004-none", "unknown"],
    ]);
  });

  it("keeps a routine's last run and its allowance offer together (items 237t and 237p), each in its own field", async () => {
    const { req } = await opened({ routines: [nightReplyJson({ lastRun: ran, allowanceOffer: true }), routineJson({ lastRun: null })], schedules: [] });
    const { routines } = await req("routine.list", {});
    expect(routines.map((r: { id: string; lastRun: unknown; allowanceOffer: boolean }) => [r.id, r.lastRun, r.allowanceOffer])).toEqual([
      ["rt-0002-night", { status: "failed", at: T0 / 1000, reason: "messages_unavailable", job: null }, true],
      ["rt-0001-brief", null, false],
    ]);
  });

  it("runs a routine through POST /v1/routines/run with exactly { routineId, press, pressedAt }, and the same press is the same run", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    const before = writes(api).length;
    const first = await req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "press-1", pressedAt: NOW });
    expect(writes(api).slice(before)).toEqual([["POST", "/v1/routines/run", OWNER_A, { routineId: "rt-0001-brief", press: "press-1", pressedAt: NOW }]]);
    expect(first.run).toEqual({ status: "done", at: NOW / 1000, reason: null, job: "task-run-1" });
    expect((await req("routine.list", {})).routines[0].lastRun).toEqual(first.run);
    expect(await req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "press-1", pressedAt: NOW })).toEqual(first);
  });

  it("keeps a newer latest run when a press answers an older run", async () => {
    // The kept read already holds a run another device finished after the run this press started (the API answers a retried
    // press with its own run, whatever has happened since).
    const newerAt = new Date(NOW + 600_000).toISOString();
    const newer = { ...ran, status: "done", reason: undefined, instant: newerAt, at: newerAt, taskId: "task-newer" };
    const { req } = await opened({ routines: [routineJson({ lastRun: newer })], schedules: [] });
    const answered = await req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "press-1", pressedAt: NOW });
    expect(answered.run.job).toBe("task-run-1");
    expect((await req("routine.list", {})).routines[0].lastRun).toMatchObject({ job: "task-newer" });
  });

  it("starts a run for each routine when two are pressed with the same press id", async () => {
    const { req } = await opened({ routines: [routineJson(), routineJson({ id: "rt-0002-post", name: "Weekly post", member: "pim" })], schedules: [] });
    const a = await req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "same", pressedAt: NOW });
    const b = await req("routine.run", { shop: SHOP_A.id, routine: "rt-0002-post", press: "same", pressedAt: NOW });
    expect(b.run.job).not.toBe(a.run.job);
  });

  it("says a refusal of Run it again in words, and refuses a routine the read does not list, or a helper's, with nothing sent", async () => {
    const { api, req } = await opened({ routines: [routineJson({ paused: true })], schedules: [] });
    expect(await refusal(req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "p1", pressedAt: NOW }))).toEqual({ code: "routine_paused", message: "Not started: the routine is off." });
    api.on("POST", "/v1/routines/run", { status: 409, json: { error: "running" } });
    expect(await refusal(req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "p2", pressedAt: NOW }))).toEqual({ code: "running", message: t("routines.run.running") });
    const before = writes(api).length;
    expect(await refusal(req("routine.run", { shop: SHOP_A.id, routine: "rt-9999-none", press: "p3", pressedAt: NOW }))).toMatchObject({ code: "not_found" });
    expect(await refusal(req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "not a press", pressedAt: NOW }))).toMatchObject({ code: "bad_request" });
    await req("shops.switch", { shop: SHOP_B.id });
    expect(await refusal(req("routine.run", { shop: SHOP_B.id, routine: "rt-0001-brief", press: "p4", pressedAt: NOW }))).toMatchObject({ code: "owner_only" });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("says each refusal of a press in words, and sends a press with no time nowhere (crpress)", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    const before = writes(api).length;
    for (const pressedAt of [undefined, 0, -1, 1.5, "1"]) {
      expect([pressedAt, await refusal(req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "p0", pressedAt } as never))])
        .toEqual([pressedAt, expect.objectContaining({ code: "bad_request" })]);
    }
    expect(writes(api).slice(before)).toEqual([]);
    const words: [string, string][] = [["already_pressed", t("routines.run.alreadyPressed")], ["press_expired", t("routines.run.expired")],
      ["press_clock", t("routines.run.clock")]];
    for (const [error, message] of words) {
      api.on("POST", "/v1/routines/run", { status: 409, json: { error } });
      expect(await refusal(req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: `p-${error}`, pressedAt: NOW }))).toEqual({ code: error, message });
    }
    api.on("POST", "/v1/routines/run", { status: 429, json: { error: "too_many_presses" } });
    expect(await refusal(req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "p-many", pressedAt: NOW })))
      .toMatchObject({ message: t("routines.run.tooMany") });
  });

  it("answers a press refused as taken or too old only after the read that shows what the API now holds (CodeRabbit on #1020)", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    for (const error of ["already_pressed", "press_expired"]) {
      api.on("POST", "/v1/routines/run", { status: 409, json: { error } });
      const held = api.hold("GET", "/v1/shops");
      let settled: unknown = "pending";
      const pending = req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: `p-${error}`, pressedAt: NOW }).then((v) => (settled = v), (e: BridgeError) => (settled = e));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(settled, `${error} waits for the read`).toBe("pending");
      held.release();
      await pending;
      expect(settled).toMatchObject({ code: error });
    }
  });
});

describe("a routine in the owner's words, read through the allowance (item 237t2)", () => {
  const WORDS = "Every Friday at 4pm, post where the stall will be";
  const ENTER = "enter-0000000000000001";
  const PATH = "/v1/buddy/hosted/routine";
  const reading = (proposal: unknown) => ({ status: 200, json: { proposal } });
  const FRIDAY = { action: "send", trigger: { kind: "weekly", weekdays: [5], at: "16:00" } };

  it("sends exactly the request id and the words, with the workspace owner's session, and answers the package's card", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    api.on("POST", PATH, reading(FRIDAY));
    const { proposal } = await req("routine.propose", { shop: SHOP_A.id, words: `  ${WORDS} `, request: ENTER });
    // The name is the owner's words; asking first is the package's answer for sending, which the API never sent.
    expect(proposal).toEqual({ name: WORDS, action: "send", trigger: FRIDAY.trigger, when: "Every Friday at 16:00", timeZone: "Asia/Bangkok", asksFirst: true });
    expect(api.to("POST", PATH).map((c) => [c.bearer, c.body])).toEqual([[OWNER_A, { requestId: ENTER, words: WORDS }]]);
    // Nothing was kept: no routine was made.
    expect(api.to("POST", "/v1/routines")).toEqual([]);
  });

  it("makes a draft said for the night a daily routine that only drafts, as Practice does", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    api.on("POST", PATH, reading({ action: "draft", trigger: { kind: "window", from: "22:00", to: "08:00" } }));
    const { proposal } = await req("routine.propose", { shop: SHOP_A.id, words: "every night draft tomorrow's post", request: ENTER });
    expect(proposal).toMatchObject({ trigger: { kind: "daily", at: "22:00" }, asksFirst: false });
  });

  it("says could not tell for an answer the strict reader refuses, and for the API's unclear answers", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    const cases: Array<[unknown, string, string]> = [
      [{ proposal: { ...FRIDAY, asksFirst: false } }, "unclear", t("routines.words.unclear")],
      [{ proposal: { action: "refund", trigger: FRIDAY.trigger } }, "unclear", t("routines.words.unclear")],
      [{ proposal: FRIDAY, extra: 1 }, "unclear", t("routines.words.unclear")],
      [{}, "unclear", t("routines.words.unclear")],
      [{ unclear: "answer" }, "unclear", t("routines.words.unclear")],
      [{ unclear: "when" }, "unclear_when", t("routines.words.modelWhen")],
      [{ unclear: "what" }, "unclear_what", t("routines.words.modelWhat")],
    ];
    for (const [json, code, message] of cases) {
      api.on("POST", PATH, { status: 200, json });
      expect(await refusal(req("routine.propose", { shop: SHOP_A.id, words: WORDS, request: ENTER })), JSON.stringify(json)).toEqual({ code, message });
    }
  });

  it("says each state of the allowance in its own words, sends once, and never puts the words in a refusal", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    const cases: Array<[Parameters<typeof api.on>[2], string, string]> = [
      [{ status: 404, json: { error: "not_enabled" } }, "allowance_off", t("routines.words.off")],
      [{ status: 402, json: { error: "allowance_used" } }, "allowance_used", t("routines.words.spent")],
      [{ status: 403, json: { error: "consent_required" } }, "consent_required", t("routines.words.consent")],
      [{ status: 503, json: { error: "hosted_unavailable" } }, "allowance_unreachable", t("routines.words.unreachable")],
      [{ status: 429, json: { error: "rate_limited" } }, "allowance_unreachable", t("routines.words.unreachable")],
      // A second delivery the meter already has, and an answer lost on the way: the call may have been made.
      [{ status: 409, json: { error: "already_sent" } }, "unconfirmed", t("routines.words.unconfirmed")],
      ["failed", "unconfirmed", t("routines.words.unconfirmed")],
      // The transport says offline for a timeout or a drop after the request left: that too may have been counted.
      ["offline", "unconfirmed", t("routines.words.unconfirmed")],
      // An API with no such route: there truly is no model to ask.
      [{ status: 404, json: { error: "not_found" } }, "needs_model", t("routines.wordsNotYet")],
    ];
    for (const [answer, code, message] of cases) {
      api.on("POST", PATH, answer);
      const before = api.to("POST", PATH).length;
      const refused = await refusal(req("routine.propose", { shop: SHOP_A.id, words: WORDS, request: ENTER }));
      expect(refused, code).toEqual({ code, message });
      expect(JSON.stringify(refused).includes(WORDS)).toBe(false);
      expect(api.to("POST", PATH).length - before, code).toBe(1);
    }
    expect(t("routines.words.off")).not.toBe(t("routines.wordsNotYet"));
  });

  it("says could not confirm when the answer takes longer than its limit, and drops the late answer", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    api.on("POST", PATH, reading(FRIDAY));
    const held = api.hold("POST", PATH);
    let settled: unknown = "pending";
    const pending = req("routine.propose", { shop: SHOP_A.id, words: WORDS, request: ENTER }).then((v) => (settled = v), (e: BridgeError) => (settled = e));
    await vi.advanceTimersByTimeAsync(PROPOSE_WAIT_MS - 1);
    expect(settled).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(settled).toEqual({ code: "unconfirmed", message: t("routines.words.unconfirmed") });
    held.release();
    expect(api.to("POST", PATH)).toHaveLength(1);
  });

  it("refuses with nothing sent: a workspace the person helps at, no words, words past 80, and a request id that is not one", async () => {
    const { api, req } = await opened({ routines: [routineJson()], schedules: [] });
    expect(await refusal(req("routine.propose", { shop: SHOP_A.id, words: "x".repeat(81), request: ENTER }))).toMatchObject({ code: "too_long" });
    expect(await refusal(req("routine.propose", { shop: SHOP_A.id, words: "   ", request: ENTER }))).toMatchObject({ code: "empty" });
    expect(await refusal(req("routine.propose", { shop: SHOP_A.id, words: WORDS, request: "short" }))).toMatchObject({ code: "invalid_request" });
    await req("shops.switch", { shop: SHOP_B.id });
    expect(await refusal(req("routine.propose", { shop: SHOP_B.id, words: WORDS, request: ENTER }))).toMatchObject({ code: "owner_only" });
    expect(api.to("POST", PATH)).toEqual([]);
  });
});

describe("reading an owned shop's work", () => {
  it("fails the whole read rather than show half a shop when its tasks, schedules or attention items cannot be read", async () => {
    for (const [path, answer] of [
      ["/v1/tasks", { status: 503, json: { error: "tasks_unavailable" } }],
      ["/v1/tasks", { status: 400, json: { error: "invalid_cursor" } }],
      ["/v1/schedules", { status: 503, json: { error: "schedules_unavailable" } }],
      ["/v1/inbound/attention", { status: 503, json: { error: "attention_unavailable" } }],
    ] as const) {
      const { api, host } = await opened();
      api.on("GET", path, answer);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(host.link, path).toBe("unavailable");
    }
  });

  it("reads a deleted shop's list as no tasks, as its export was read", async () => {
    const { api, req } = await opened();
    api.on("GET", "/v1/tasks", { status: 404, json: { error: "tenant_deleted", deletedAt: iso(T0) } });
    await vi.advanceTimersByTimeAsync(61_000);
    expect((await req("thread.list", { bot: "buddy" })).threads).toEqual([]);
    expect((await req("jobs.list", {})).jobs).toEqual([]);
    // its team and routines still show: they are another read
    expect((await req("bots.list", {})).bots.map((b: { name: string }) => b.name)).toEqual(["buddy", "nam", "pim", "ton"]);
  });

  it("shows the shop's asks only when its session may not read its work (403 owner_only)", async () => {
    for (const path of ["/v1/routines", "/v1/tasks", "/v1/schedules", "/v1/inbound/attention"]) {
      const { api, req } = await opened();
      api.on("GET", path, { status: 403, json: { error: "owner_only" } });
      await vi.advanceTimersByTimeAsync(61_000);
      expect((await req("bots.list", {})).bots.map((b: { name: string }) => b.name), path).toEqual(["buddy"]);
      expect((await req("thread.list", { bot: "buddy" })).threads, path).toEqual([]);
    }
  });

  it("keeps each owned shop's work under its own id, and shows it while the API cannot be reached", async () => {
    const { api, disk, host, req } = await opened();
    // sealing takes a few turns more than writing did
    await vi.waitFor(() => expect(disk.files.size).toBe(1));
    const text = await openedFile([...disk.files.values()][0]);
    const file = JSON.parse(text);
    const [a, b] = file.snapshot.shops;
    expect(a.id).toBe(SHOP_A.id);
    expect(Object.keys(a.work).sort()).toEqual(["attention", "routines", "schedules", "tasks", "team"]);
    expect(b.id).toBe(SHOP_B.id);
    expect(b.work).toBeUndefined();
    // the viewed shop's work is its record's alone, not kept twice
    expect(file.snapshot.tasks).toEqual([]);
    const kept = decodeCached(text, NOW);
    expect(kept.kind === "usable" && kept.snapshot.team?.members).toEqual(["nam", "pim", "ton"]);
    api.on("GET", "/v1/shops", "offline");
    await vi.advanceTimersByTimeAsync(61_000);
    expect(host.cache.kind).toBe("showing");
    expect((await req("jobs.list", {})).jobs).toHaveLength(3);
    // a change to the team needs the live shop
    const before = writes(api).length;
    expect(await refusal(req("team.pause", {}))).toEqual({ code: "offline", message: t("rt.offline") });
    // and so does Run it again: a press from a saved read would start a run the owner never saw the live state of
    expect(await refusal(req("routine.run", { shop: SHOP_A.id, routine: "rt-0001-brief", press: "press-offline", pressedAt: NOW })))
      .toEqual({ code: "offline", message: t("rt.offline") });
    // and so does reading a routine from the owner's words: it spends the allowance, and must not go while only the kept read shows
    api.on("POST", "/v1/buddy/hosted/routine", { status: 200, json: { proposal: { action: "send", trigger: { kind: "weekly", weekdays: [5], at: "16:00" } } } });
    expect(await refusal(req("routine.propose", { shop: SHOP_A.id, words: "Every Friday at 4pm, post where the stall will be", request: "enter-0000000000000001" })))
      .toEqual({ code: "offline", message: t("rt.offline") });
    expect(api.to("POST", "/v1/buddy/hosted/routine")).toEqual([]);
    expect(writes(api).slice(before)).toEqual([]);
  });
});

describe("under the app's own store", () => {
  it("lists the owned shop's team, and holds every member but Manut once everyone is paused", async () => {
    const { rt } = await opened();
    const store = createStore(rt, { firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
    await store.actions.init();
    for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(5);
    expect(store.getState().bots.map((b) => b.name)).toEqual(["buddy", "nam", "pim", "ton"]);
    await store.actions.teamPause();
    for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(5);
    expect(store.getState().bots.filter((b) => b.paused).map((b) => b.name)).toEqual(["nam", "pim", "ton"]);
  });
});

describe("a change names the shop its list was read for", () => {
  /** A second shop the person owns, with a routine of its own. */
  const SHOP_C = { id: "pilot:shop-c", name: "Baan Suk", ownerName: "Fon", role: "owner" as const };
  const OWNER_C = shopToken(SHOP_C.id, "owner");
  const brewC = routineJson({ id: "rt-c-0001", name: "Baan Suk brief" });

  async function two() {
    return opened({}, [SHOP_A, SHOP_B, SHOP_C], { [SHOP_C.id]: { routines: [brewC] } });
  }

  it("names the shop each list was read for, and the shop viewed is the one it names", async () => {
    const { req } = await two();
    expect((await req("routine.list", {})).shop).toBe(SHOP_A.id);
    await req("shops.switch", { shop: SHOP_C.id });
    const listed = await req("routine.list", {});
    expect(listed.shop).toBe(SHOP_C.id);
    expect(listed.routines.map((r: { id: string }) => r.id)).toEqual(["rt-c-0001"]);
  });

  it("sends a change to the shop it names, with that shop's own session, although the switcher shows another by now", async () => {
    const { api, shops, req } = await two();
    const listedForA = await req("routine.list", {});
    // the person switches shops after the page read Northlight Studio's routines, and then flips one of its switches
    await req("shops.switch", { shop: SHOP_C.id });
    const paused = await req("routine.pause", { shop: listedForA.shop, routine: "rt-0001-brief" });
    expect(writes(api).at(-1)).toEqual(["POST", "/v1/routines/pause", OWNER_A, { routineId: "rt-0001-brief" }]);
    expect(paused.routine).toMatchObject({ id: "rt-0001-brief", enabled: false });
    expect(shops.work[SHOP_A.id].routines.find((r) => r.id === "rt-0001-brief")).toMatchObject({ paused: true });
    // what the person is looking at is Baan Suk, which that change did not touch
    const nowViewing = await req("routine.list", {});
    expect(nowViewing.shop).toBe(SHOP_C.id);
    expect(nowViewing.routines.map((r: { id: string; enabled: boolean }) => [r.id, r.enabled])).toEqual([["rt-c-0001", true]]);
    expect(api.calls.filter((c) => c.path === "/v1/routines/pause").map((c) => c.bearer)).toEqual([OWNER_A]);
    // and Northlight Studio, once shown again, has the change
    await req("shops.switch", { shop: SHOP_A.id });
    expect((await req("routine.list", {})).routines.find((r: { id: string }) => r.id === "rt-0001-brief")).toMatchObject({ enabled: false });
    expect(api.to("POST", "/v1/routines/pause").every((c) => c.bearer !== OWNER_C)).toBe(true);
  });

  it("refuses, sending nothing, a routine the named shop does not list, although another shop does", async () => {
    const { api, req } = await two();
    const before = writes(api).length;
    // rt-c-0001 is Baan Suk's, so asked of Northlight Studio it is not there
    expect(await refusal(req("routine.pause", { shop: SHOP_A.id, routine: "rt-c-0001" }))).toMatchObject({ code: "not_found" });
    expect(await refusal(req("routine.resume", { shop: SHOP_C.id, routine: "rt-0001-brief" }))).toMatchObject({ code: "not_found" });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("refuses, sending nothing, a change that names no shop, one that is not the person's, and a person's own tenant", async () => {
    const { api, req } = await two();
    const before = writes(api).length;
    for (const named of [{}, { shop: null }, { shop: "pilot:someone-elses" }, { shop: 7 }])
      expect(await refusal(req("routine.pause", { ...named, routine: "rt-0001-brief" })), JSON.stringify(named)).toMatchObject({ code: "not_found" });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("refuses a shop the person helps at with the owner's name, sending nothing, and says the same of its list", async () => {
    const { api, req } = await two();
    const before = writes(api).length;
    for (const op of ["routine.pause", "routine.resume"])
      expect(await refusal(req(op, { shop: SHOP_B.id, routine: "rt-0001-brief" })), op).toEqual({ code: "owner_only", message: t("rt.ownerOnly", { owner: "Noi", shop: "Ran Pa Noi" }) });
    expect(writes(api).slice(before)).toEqual([]);
  });

  it("shows another shop's change at once only when it is the shop viewed, and tells the screens only then", async () => {
    const { rt, req } = await two();
    const heard: string[] = [];
    rt.on("routines.update", () => heard.push("routines.update"));
    // viewing Northlight Studio: a change to Baan Suk leaves what is shown as it is
    await req("routine.pause", { shop: SHOP_C.id, routine: "rt-c-0001" });
    // the read that follows a change is waited for, so the next change is not read over by one made before it
    await vi.advanceTimersByTimeAsync(5);
    expect((await req("routine.list", {})).routines.find((r: { id: string }) => r.id === "rt-0001-brief")).toMatchObject({ enabled: true });
    expect(heard).toEqual([]);
    // a change to the shop viewed is shown and told
    await req("routine.pause", { shop: SHOP_A.id, routine: "rt-0001-brief" });
    await vi.advanceTimersByTimeAsync(5);
    expect(heard).toEqual(["routines.update"]);
  });
});

describe("item 365: last 10 runs, honest states, and disabling routines on member removal", () => {
  it("caps recentRuns at 10 newest runs, decodes run progress, and derives partial progress from task actions", async () => {
    const runs = Array.from({ length: 12 }, (_, i) => ({
      routineId: "rt-0001-brief",
      instant: new Date(T0 - i * 60_000).toISOString(),
      status: "done",
      member: "ton",
      at: new Date(T0 - i * 60_000).toISOString(),
      taskId: `task-${i + 1}`,
      ...(i === 0 ? { progress: { sent: 2, total: 3 } } : {}),
    }));
    const derivedRun = {
      routineId: "rt-0002-post",
      instant: new Date(T0).toISOString(),
      status: "done",
      member: "pim",
      at: new Date(T0).toISOString(),
      taskId: "task-partial",
    };
    const partialTask = {
      task: { id: "task-partial", title: "Reminders", objective: "Send reminders", state: "completed", updatedAt: new Date(T0).toISOString() },
      events: [],
      actions: [
        { id: "a1", operationType: "line.message.push", targetResourceId: "c1", recipients: [], payload: {}, state: "confirmed" },
        { id: "a2", operationType: "line.message.push", targetResourceId: "c2", recipients: [], payload: {}, state: "confirmed" },
        { id: "a3", operationType: "line.message.push", targetResourceId: "c3", recipients: [], payload: {}, state: "failed" },
      ],
      attempts: [],
      drafts: [],
    };
    const { req } = await opened({
      routines: [
        routineJson({ lastRun: runs[0], recentRuns: runs }),
        routineJson({ id: "rt-0002-post", name: "Reminders", member: "pim", lastRun: derivedRun, recentRuns: [derivedRun] }),
      ],
      tasks: [partialTask],
      schedules: [],
    });
    const { routines } = await req("routine.list", {});
    expect(routines[0].recentRuns).toHaveLength(10);
    expect(routines[0].lastRun).toMatchObject({ job: "task-1", progress: { sent: 2, total: 3 } });
    expect(routines[1].lastRun).toMatchObject({ job: "task-partial", progress: { sent: 2, total: 3 } });
  });

  it("marks Waiting for you from live open approvals and Paused with everyone from team pause", async () => {
    // `opened` seeds an open approval on `taskId: "task-reply"` for SHOP_A.
    const waitingRun = {
      routineId: "rt-0001-brief",
      instant: new Date(T0).toISOString(),
      status: "done",
      member: "ton",
      at: new Date(T0).toISOString(),
      taskId: "task-reply",
    };
    const { req } = await opened({
      team: { paused: true, since: new Date(T0).toISOString(), members: ["nam", "pim", "ton"] },
      routines: [routineJson({ lastRun: waitingRun, recentRuns: [waitingRun], next: null }), routineJson({ id: "rt-0003-books", paused: true, next: null })],
      schedules: [],
    });
    const { routines } = await req("routine.list", {});
    expect(routines[0]).toMatchObject({ enabled: true, pausedWithEveryone: true, waitingForYou: true, next: null });
    expect(routines[1]).toMatchObject({ enabled: false, pausedWithEveryone: false, waitingForYou: false, next: null });
  });

  it("disables a removed member's routines immediately with member_removed reason and refuses resume with localized member_off", async () => {
    const { api, req } = await opened({
      routines: [
        routineJson({ id: "rt-ton-on", member: "ton", paused: false }),
        routineJson({ id: "rt-ton-off", member: "ton", paused: true, next: null }),
        routineJson({ id: "rt-pim-on", member: "pim", paused: false }),
      ],
      schedules: [],
    });
    // Keep follow-up GET /v1/routines reflecting the API's disabled state.
    api.on("POST", "/v1/team/removal", {
      status: 200,
      json: {
        request: {
          id: "rem-ton-1",
          kind: "command",
          revision: 1,
          createdAt: NOW,
          expiresAt: NOW + 600_000,
          detail: { action: "team.member.remove", tenant: SHOP_A.id, shopName: SHOP_A.name, memberId: "ton", name: "Ton" },
          options: [{ id: "remove", label: "Remove", effect: "approve" }, { id: "keep", label: "Keep", effect: "decline" }],
        },
      },
    });
    api.on("POST", "/v1/team/removal/decision", {
      status: 200,
      json: { decision: { requestId: "rem-ton-1", seenRevision: 1, optionId: "remove", decidedBy: "owner-1", role: "owner", decidedAt: NOW } },
    });
    api.on("POST", "/v1/team/remove", {
      status: 200,
      json: { team: { paused: false, since: null, members: ["nam", "pim"] } },
    });
    api.on("GET", "/v1/routines", {
      status: 200,
      json: {
        tenant: SHOP_A.id,
        team: { paused: false, since: null, members: ["nam", "pim"] },
        routines: [
          routineJson({ id: "rt-ton-on", member: "ton", paused: true, pausedReason: "member_removed", next: null }),
          routineJson({ id: "rt-ton-off", member: "ton", paused: true, next: null }),
          routineJson({ id: "rt-pim-on", member: "pim", paused: false }),
        ],
        questions: [],
      },
    });
    const approval = await req("team.removal", { member: "ton", shop: SHOP_A.id });
    await req("team.removalDecision", { approval, approve: true, shop: SHOP_A.id });
    await req("team.remove", { member: "ton", approval: approval.id, shop: SHOP_A.id });
    const listed = (await req("routine.list", {})).routines;
    expect(listed.find((r: { id: string }) => r.id === "rt-ton-on")).toMatchObject({ enabled: false, pausedReason: "member_removed", next: null });
    expect(listed.find((r: { id: string }) => r.id === "rt-ton-off")).toMatchObject({ enabled: false, pausedReason: null, next: null });
    expect(listed.find((r: { id: string }) => r.id === "rt-pim-on")).toMatchObject({ enabled: true, pausedReason: null });

    api.on("POST", "/v1/routines/resume", { status: 409, json: { error: "member_off" } });
    expect(await refusal(req("routine.resume", { shop: SHOP_A.id, routine: "rt-ton-on" })))
      .toEqual({ code: "member_off", message: t("routines.err.memberOff") });
  });

  it("clears pausedWithEveryone and emits routines.update immediately on team.resume even before the next poll", async () => {
    const { api, rt, req } = await opened({
      team: { paused: true, since: new Date(T0).toISOString(), members: ["nam", "pim", "ton"] },
      routines: [routineJson({ id: "rt-1", paused: false, pausedWithEveryone: true, next: null })],
      schedules: [],
    });
    const heard: string[] = [];
    rt.on("routines.update", () => heard.push("routines.update"));
    api.on("POST", "/v1/team/resume", { status: 200, json: { team: { paused: false, since: null, members: ["nam", "pim", "ton"] } } });
    const poll = api.hold("GET", "/v1/routines");
    await req("team.resume", { shop: SHOP_A.id });
    expect(heard).toContain("routines.update");
    expect((await req("routine.list", {})).routines[0]).toMatchObject({ id: "rt-1", enabled: true, pausedWithEveryone: false });
    expect((await req("automations.list", {})).automations[0].paused_with_everyone).toBeUndefined();
    poll.release();
  });

  it("uses live post-await team state when building a RoutineRow after a routine write", async () => {
    const { api, req } = await opened({
      team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
      routines: [routineJson({ id: "rt-1", paused: true, next: null })],
      schedules: [],
    });
    api.on("POST", "/v1/routines/resume", {
      status: 200,
      json: { routine: routineJson({ id: "rt-1", paused: false, next: new Date(T0 + 3_600_000).toISOString() }) },
    });
    api.on("POST", "/v1/team/pause", {
      status: 200,
      json: { team: { paused: true, since: new Date(NOW).toISOString(), members: ["nam", "pim", "ton"] } },
    });
    const resumeHold = api.hold("POST", "/v1/routines/resume");
    const resuming = req("routine.resume", { shop: SHOP_A.id, routine: "rt-1" });
    await req("team.pause", { shop: SHOP_A.id });
    resumeHold.release();
    const { routine } = await resuming;
    expect(routine).toMatchObject({ id: "rt-1", enabled: true, pausedWithEveryone: true, next: null });
  });

  it("treats an all-unreadable recentRuns array as unknown rather than empty", async () => {
    const { req } = await opened({
      routines: [routineJson({ id: "rt-bad", lastRun: { status: "exploded" }, recentRuns: [{ status: "exploded" }] })],
      schedules: [],
    });
    const row = (await req("routine.list", {})).routines[0];
    expect(row.lastRun).toBe("unknown");
    expect(row.recentRuns).toBeUndefined();
  });

  it("keeps distinct routine.run jobs that land in the same second", async () => {
    const first = { routineId: "rt-1", instant: iso(T0), status: "done", member: "ton", at: iso(T0), taskId: "task-a" };
    const second = { routineId: "rt-1", instant: iso(T0), status: "done", member: "ton", at: iso(T0), taskId: "task-b" };
    const { api, req } = await opened({
      routines: [routineJson({ id: "rt-1", lastRun: first, recentRuns: [first] })],
      schedules: [],
    });
    const poll = api.hold("GET", "/v1/routines");
    api.on("POST", "/v1/routines/run", { status: 200, json: { run: second } });
    await req("routine.run", { shop: SHOP_A.id, routine: "rt-1", press: "11111111-1111-4111-8111-111111111111", pressedAt: NOW });
    const runs = (await req("routine.list", {})).routines[0].recentRuns;
    expect(runs.map((r: { job: string }) => r.job)).toEqual(["task-b", "task-a"]);
    poll.release();
  });
});
