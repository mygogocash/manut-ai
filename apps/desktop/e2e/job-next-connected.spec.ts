// Try this step again, Skip and Start it again on the Connected runtime (item 237o2; docs/decisions/237o2-job-next-connected.md), over
// a stubbed desktop shell whose API answers `POST /v1/jobs/next` as apps/api does: each press is taken once by its id, Try again adds
// a new run to the same task, Skip marks the failed run skipped, and Start it again makes a new task and keeps the stopped one. The
// stub keeps every press it was sent, and every run it made, for the spec to read back. A press sent again after a lost answer goes
// with the same id and starts nothing more. The clock is fixed at 24 November 2026.
// Shots: MANUT_SHOTS=<dir> -> job-next-connected-{offers,skipped,restarted}.png
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openHistory } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS || "";

test.use({
  timezoneId: "Asia/Bangkok",
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

const NOW = new Date("2026-11-24T03:00:00Z");

type Press = { taskId: string; act: string; pressId: string; attemptId: string };
type Stage = { __presses: Press[]; __runs: string[]; __loseNext: number };

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `job-next-connected-${name}.png`) });
}

/** One owner, one workspace, three member's jobs: Pim's post failed at its model call, Ton's summary failed on the budget, and Nam's
 *  reply the owner stopped. `__loseNext` is how many answers of `POST /v1/jobs/next` to lose (a 503) after the press was taken. */
async function stubShell(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
    const w = window as unknown as Stage;
    w.__presses = [];
    w.__runs = [];
    w.__loseNext = 0;
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const sec = (ms: number) => ms / 1000;
    const shop = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
    const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
    const cache = new Map<string, string>();
    type Attempt = { id: string; executorId: string; status: string; outcome: string; reason?: string; finishedAt: number; deadline: number; leaseUntil: number; skippedAt?: number };
    type Listed = { task: Record<string, unknown>; events: Record<string, unknown>[]; actions: unknown[]; attempts: Attempt[]; attemptsTruncated: boolean; drafts: Record<string, unknown>[] };
    let seq = 10;
    const job = (id: string, title: string, member: string, outcome: string, reason: string | null, at: number): Listed => ({
      task: { id, title, objective: `Do ${title}.`, state: "draft", location: "cloud", funding: "cloudBYOK", criteria: [], updatedAt: iso(at), tenantId: shop.id, schema: 1, rev: 2 },
      events: [
        { seq: ++seq, kind: "created", at: iso(at - 1_000), rev: 1, via: "put" },
        { seq: ++seq, kind: "updated", at: iso(at), rev: 2, via: `attempt:claim:${id}-a1` },
      ],
      actions: [],
      attempts: [{ id: `${id}-a1`, executorId: member, status: "done", outcome, ...(reason ? { reason } : {}), finishedAt: sec(at + 4_000), deadline: sec(at + 1_200_000), leaseUntil: sec(at + 300_000) }],
      attemptsTruncated: false,
      drafts: [],
    });
    const tasks: Listed[] = [
      job("worker-task-post", "Spring sale post", "pim", "failed", "provider_error", now - 3_600_000),
      job("worker-task-sum", "Sales summary for 2026-11-23", "ton", "failed", "budget", now - 3_000_000),
      job("worker-task-reply", "Reply to Kla about the deposit", "nam", "cancelled", null, now - 2_400_000),
    ];
    const taken = new Map<string, string>();
    /** A run of `member` on `listed`, done with a draft, claimed after everything before it. */
    const ran = (listed: Listed, member: string) => {
      const id = `${listed.task.id}-a${listed.attempts.length + 1}`;
      const at = Date.now() + seq * 1_000;
      listed.events.push({ seq: ++seq, kind: "updated", at: iso(at), rev: 2, via: `attempt:claim:${id}` });
      listed.attempts.push({ id, executorId: member, status: "done", outcome: "done", finishedAt: sec(at + 2_000), deadline: sec(at + 1_200_000), leaseUntil: sec(at + 300_000) });
      listed.drafts = [{ attemptId: id, member, job: "post", text: "Spring sale: 20% off everything this weekend.", at: iso(at + 2_000) }];
      w.__runs.push(String(listed.task.id));
    };
    /** `POST /v1/jobs/next` as apps/api answers it: a press already taken answers what it showed; a view the job moved past is `moved`. */
    const next = (body: Press) => {
      w.__presses.push(body);
      const shown = taken.get(body.pressId);
      if (shown) return reply(200, { taskId: shown, already: true });
      const listed = tasks.find((x) => x.task.id === body.taskId);
      if (!listed) return reply(404, { error: "not_found" });
      const run = listed.attempts.at(-1)!;
      if (run.id !== body.attemptId || run.skippedAt !== undefined) return reply(409, { error: "moved" });
      let job = body.taskId;
      if (body.act === "retry" && run.outcome === "failed") ran(listed, run.executorId);
      else if (body.act === "skip" && run.outcome === "failed") run.skippedAt = sec(Date.now() + ++seq * 1_000);
      else if (body.act === "restart" && run.outcome === "cancelled") {
        const fresh: Listed = { ...job0(listed), task: { ...listed.task, id: `worker-task-new-${tasks.length}` } };
        ran(fresh, run.executorId);
        tasks.push(fresh);
        job = String(fresh.task.id);
      } else return reply(409, { error: "not_offered" });
      taken.set(body.pressId, job);
      if (w.__loseNext > 0) {
        w.__loseNext -= 1;
        return reply(503, { error: "next_unconfirmed" });
      }
      return reply(200, body.act === "skip" ? { taskId: job, already: false } : { taskId: job, member: run.executorId, outcome: "done", already: false });
    };
    const job0 = (l: Listed): Listed => ({ ...l, events: [{ seq: ++seq, kind: "created", at: iso(Date.now()), rev: 1, via: "put" }], attempts: [], drafts: [] });
    let n = 0;
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => ++n,
      invoke: async (cmd: string, args: { url?: string; method?: string; key?: string; text?: string; body?: string | null }) => {
        if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
        if (cmd === "api_session_read") {
          return JSON.stringify({ v: 1, origin: "https://dev.manut.xyz", tenant: "apple:owner-1", deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now });
        }
        if (cmd === "shop_cache_write") return void cache.set(String(args.key), String(args.text));
        if (cmd === "shop_cache_read") return cache.get(String(args.key)) ?? null;
        if (cmd !== "api_request") return null;
        const url = new URL(String(args.url));
        switch (`${args.method} ${url.pathname}`) {
          case "GET /v1/shops":
            return reply(200, { shops: [{ ...shop, role: "owner" }] });
          case "POST /v1/shops/session":
            return reply(200, { shop, role: "owner", account: { id: "owner-account-1" }, session: { accessToken: "mos1.shop-a", expiresAt: iso(now + 30 * 86_400_000) } });
          case "POST /v1/jobs/next":
            return next(JSON.parse(String(args.body)) as Press);
          case "GET /v1/approvals":
            return reply(200, { state: "open", approvals: [] });
          case "GET /v1/tasks":
            return reply(200, { tasks: structuredClone(tasks), next: null });
          case "GET /v1/schedules":
            return reply(200, { schedules: [] });
          case "GET /v1/inbound/attention":
            return reply(200, { items: [] });
          case "GET /v1/routines":
            return reply(200, { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          default:
            return reply(404, { error: "not_found" });
        }
      },
    };
  });
}

const stage = (page: Page) => page.evaluate(() => {
  const w = window as unknown as Stage;
  return { presses: w.__presses, runs: w.__runs };
});

async function openJob(page: Page, title: string) {
  await page.goto("/");
  await openHistory(page);
  await page.getByTestId("history-row").filter({ hasText: title }).first().click();
  await expect(page.getByTestId("canvas-title")).toHaveText(title);
}

test("a failed member's job offers Try this step again and Skip; Try again runs it once, on the same task, however fast it is pressed", async ({ page }) => {
  await stubShell(page);
  await openJob(page, "Spring sale post");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Needs a look");
  await expect(page.getByTestId("job-next-retry")).toBeVisible();
  await expect(page.getByTestId("job-next-skip")).toBeVisible();
  await expect(page.getByTestId("job-next-restart")).toHaveCount(0);
  await expect(page.getByTestId("job-next-none")).toHaveCount(0);
  await shot(page, "offers");

  await page.getByTestId("job-next-retry").dblclick();
  await expect(page.getByTestId("job-next-status")).toHaveText("Trying that step again. If it sends anything, it asks you first, and the question appears in Needs you.");
  await expect(page.getByTestId("job-next-retry")).toHaveCount(0);
  const { presses, runs } = await stage(page);
  expect(presses).toEqual([{ taskId: "worker-task-post", act: "retry", pressId: expect.stringMatching(/^[0-9a-f-]{36}$/), attemptId: "worker-task-post-a1" }]);
  expect(runs).toEqual(["worker-task-post"]);
  await expect(page.getByTestId("canvas-tag")).not.toHaveText("Needs a look");
});

test("Skip leaves the failed step undone, runs nothing, and the job says Partly done with nothing left to try", async ({ page }) => {
  await stubShell(page);
  await openJob(page, "Sales summary for 2026-11-23");
  await page.getByTestId("job-next-skip").click();
  await expect(page.getByTestId("job-next-status")).toHaveText("Skipped. That step was not done, so the job now shows Partly done.");
  await expect(page.getByTestId("job-next-status")).toBeFocused();
  await expect(page.getByTestId("job-timeline")).toContainText("Partly done");
  await expect(page.getByTestId("job-next-retry")).toHaveCount(0);
  await expect(page.getByTestId("job-next-skip")).toHaveCount(0);
  await expect(page.getByTestId("job-next-none")).toHaveCount(0);
  const { presses, runs } = await stage(page);
  expect(presses.map((p) => [p.taskId, p.act])).toEqual([["worker-task-sum", "skip"]]);
  expect(runs).toEqual([]);
  await shot(page, "skipped");
});

test("Start it again after a lost answer says it could not confirm, and pressing again starts no second run", async ({ page }) => {
  await stubShell(page);
  await openJob(page, "Reply to Kla about the deposit");
  await expect(page.getByTestId("canvas-tag")).toHaveText("Stopped");
  await expect(page.getByTestId("job-next-retry")).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as Stage).__loseNext = 1));
  await page.getByTestId("job-next-restart").click();
  await expect(page.getByTestId("job-next-error")).toHaveText(/We couldn't confirm whether this started/);
  // The stopped job is kept as it was, so it still offers Start it again; the press is the same one.
  await page.getByTestId("job-next-restart").click();
  await expect(page.getByTestId("job-next-status")).toContainText("Started again as a new run. This run is kept as it was.");
  await expect(page.getByTestId("job-next-error")).toHaveCount(0);
  await expect(page.getByTestId("canvas-tag")).toHaveText("Stopped");
  const { presses, runs } = await stage(page);
  expect(presses).toHaveLength(2);
  expect(presses[1]).toEqual(presses[0]);
  expect(runs).toHaveLength(1);
  await shot(page, "restarted");
  await page.getByTestId("job-next-open").click();
  await expect(page.getByTestId("canvas-title")).toHaveText("Reply to Kla about the deposit");
  await expect(page.getByTestId("canvas-tag")).not.toHaveText("Stopped");
});
