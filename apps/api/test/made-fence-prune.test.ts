import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelAttempt, startAttempt, workerPort, type JobFlags } from "../src/job-flow";
import { KEEP_FENCE_KEEP_MS, MAX_FENCE_PRUNE, MAX_FENCES } from "../src/made-store";
import { tenantCall } from "../src/tenant-data";
import { asSession, bindings, linkedOwner, setFlags, setupShop, shopConsents, shopTask } from "./people-fixtures";

// A Stop's fence is kept for KEEP_FENCE_KEEP_MS and then pruned (made-store.ts; docs/decisions/crfence-keep-fence-prune.md).
// The clock is the test's: only Date is faked, so every wait is a step of it and no test sleeps.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as typeof bindings & { MODEL_PROVIDER: string };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const made = { kind: "page" as const, name: "Opening hours", body: { format: "markdown" as const, text: "# Hours" } };
const T0 = Date.UTC(2026, 11, 9, 0, 0, 0);

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 })) as unknown as typeof fetch);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function store() {
  const shop = await setupShop();
  const call = (path: string, body: Record<string, unknown>) => tenantCall(bindings, shop.tenant, path, { method: "POST",
    headers: { "content-type": "application/json", "x-made": "1" }, body: JSON.stringify({ tenant: shop.tenant, ...body }) });
  const fence = async (attemptId: string) => (await call("/made/fence", { attemptId })).json();
  const read = async (attemptId: string) => {
    const response = await call("/made/kept", { attemptId });
    return [response.status, ((await response.json()) as { error?: string }).error ?? "item"] as const;
  };
  const keep = async (attemptId: string) => (await call("/made/keep", { member: "pim", taskId: "t1", attemptId, ...made })).json();
  return { shop, fence, read, keep };
}

describe("fences are pruned by the next write", () => {
  it("a fence past its retention goes with the next fence, a newer one stays, and a kept item's source key stays", async () => {
    const s = await store();
    await s.keep("kept-old");
    await s.fence("old");
    vi.setSystemTime(T0 + KEEP_FENCE_KEEP_MS - 1);
    await s.fence("young");
    // Not yet past the retention at that write: the old fence stands.
    expect(await s.read("old")).toEqual([409, "stopped_before_kept"]);
    vi.setSystemTime(T0 + KEEP_FENCE_KEEP_MS + 1);
    expect(await s.read("old")).toEqual([409, "stopped_before_kept"]);
    await s.fence("newest");
    expect(await s.read("old")).toEqual([404, "not_kept"]);
    expect(await s.read("young")).toEqual([409, "stopped_before_kept"]);
    expect(await s.read("newest")).toEqual([409, "stopped_before_kept"]);
    expect(await s.read("kept-old")).toEqual([200, "item"]);
  });

  it("a keep of another attempt prunes too, and never the keep's own fence", async () => {
    const s = await store();
    await s.fence("old");
    vi.setSystemTime(T0 + KEEP_FENCE_KEEP_MS + 1);
    // A keep for the very attempt whose fence is past its time is still refused: the check comes before the prune.
    expect(await s.keep("old")).toEqual({ error: "stopped_before_kept" });
    expect(await s.read("old")).toEqual([409, "stopped_before_kept"]);
    await s.keep("other");
    expect(await s.read("old")).toEqual([404, "not_kept"]);
    expect(await s.read("other")).toEqual([200, "item"]);
  });

  it("one call prunes at most MAX_FENCE_PRUNE fences: the limit plus one leaves one", async () => {
    const s = await store();
    for (let i = 0; i <= MAX_FENCE_PRUNE; i++) await s.fence(`a${String(i).padStart(2, "0")}`);
    vi.setSystemTime(T0 + KEEP_FENCE_KEEP_MS + 1);
    await s.fence("trigger");
    const left: string[] = [];
    for (let i = 0; i <= MAX_FENCE_PRUNE; i++) {
      const id = `a${String(i).padStart(2, "0")}`;
      if ((await s.read(id))[1] === "stopped_before_kept") left.push(id);
    }
    expect(left).toEqual([`a${String(MAX_FENCE_PRUNE).padStart(2, "0")}`]);
    // The next write finishes the backlog.
    await s.fence("trigger2");
    expect(await s.read(left[0]!)).toEqual([404, "not_kept"]);
  });

  it("holds at most MAX_FENCES: the oldest goes, the newest stands, and Stop is never refused", async () => {
    const s = await store();
    for (let i = 0; i < MAX_FENCES; i++) expect(await s.fence(`b${i}`)).toEqual({ fenced: true });
    expect(await s.read("b0")).toEqual([409, "stopped_before_kept"]);
    expect(await s.fence("over")).toEqual({ fenced: true });
    expect(await s.read("b0")).toEqual([404, "not_kept"]);
    expect(await s.read("b1")).toEqual([409, "stopped_before_kept"]);
    expect(await s.read("over")).toEqual([409, "stopped_before_kept"]);
  }, 60_000);

  it("keeps the fence just written when its key sorts first at the cap (same clock, smaller attempt id)", async () => {
    const s = await store();
    for (let i = 0; i < MAX_FENCES; i++) await s.fence(`b${i}`);
    expect(await s.fence("a")).toEqual({ fenced: true });
    expect(await s.read("a")).toEqual([409, "stopped_before_kept"]);
    // The oldest other fence went instead, so the store still holds MAX_FENCES.
    expect(await s.read("b0")).toEqual([404, "not_kept"]);
  }, 60_000);
});

describe("an attempt Stop ended keeps nothing once its fence is pruned", () => {
  it("the heartbeat refuses the keep, and the store answers not_kept", async () => {
    await setFlags({ officeCloud: true, officeExternalWrites: true });
    const shop = await setupShop();
    const owner = (await linkedOwner(shop)).headers;
    await shopConsents(shop.tenant);
    const taskId = await shopTask(shop.tenant);
    const started = await startAttempt(flowEnv, { tenant: shop.tenant, taskId, executorId: "pim" }, { flags: on });
    if (!started.ok) throw new Error(`attempt_not_started_${started.error}`);
    const port = workerPort(flowEnv, started.job, { flags: on });
    expect(await cancelAttempt(flowEnv, shop.tenant, taskId, started.job.attemptId, { kind: "system" })).toMatchObject({ ok: true, keep: "fenced" });
    vi.setSystemTime(T0 + KEEP_FENCE_KEEP_MS + 1);
    // Another fence is the write that prunes this one.
    await tenantCall(bindings, shop.tenant, "/made/fence", { method: "POST", headers: { "content-type": "application/json", "x-made": "1" },
      body: JSON.stringify({ tenant: shop.tenant, attemptId: "other" }) });
    const read = await tenantCall(bindings, shop.tenant, "/made/kept", { method: "POST", headers: { "content-type": "application/json", "x-made": "1" },
      body: JSON.stringify({ tenant: shop.tenant, attemptId: started.job.attemptId }) });
    expect([read.status, await read.json()]).toEqual([404, { error: "not_kept" }]);
    expect(await port.keepMade(made)).toMatchObject({ ok: false, ended: true });
    const listed = await asSession<{ items: unknown[] }>(owner, "GET", "/v1/made");
    expect(listed.body.items).toEqual([]);
  });
});
