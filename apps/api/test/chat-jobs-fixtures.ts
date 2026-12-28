import { runInDurableObject } from "cloudflare:test";
import { expect, vi } from "vitest";
import { CHAT_JOBS_PATH, chatJobsRoute, jobTaskId, type ChatJobsFlags, type ChatJobsOptions } from "../src/chat-jobs";
import type { JobRunObject } from "../src/job-run-object";
import { ProviderError, type ChatRequest, type ChatResult, type ModelProvider } from "../src/model-provider";
import type { AttemptJSON, DraftJSON, TaskDocJSON, TaskEventJSON } from "../src/task-object";
import { tenantCall } from "../src/tenant-data";
import { admin, bindings, linkedOwner, setFlags, setupShop, shopConsents, stubLine, taskStub, type Shop } from "./people-fixtures";
import { waitUntil } from "./wait";

// What the tests of a job asked for in the chat share (items 383a to 383c1; docs/pilot-api.md, "A job asked for in the chat"):
// chat-jobs.test.ts has how the words are read, chat-jobs-start.test.ts how the job is started, and chat-jobs-kept.test.ts how it
// is kept in its chat. All run the real Worker's code and objects in workerd. The model provider is a scripted double that keeps what it was asked, and the global fetch counts LINE
// pushes and answers everything else 599, so nothing can reach a network. Names, keys and messages are made up.

/// A GitHub token of the shape the app's one masker always hides.
export const KEY = `ghp_${"A1b2C3d4E5".repeat(3)}abcdef`;
/// Three customers on LINE.
export const PLOY = `U${"a".repeat(32)}`;
export const ANN = `U${"b".repeat(32)}`;
export const TANAKA = `U${"c".repeat(32)}`;

/// What a test sees of the outside: LINE's pushes, and every console line, so a test can say the owner's words reached none.
export const seen = { line: null as unknown as ReturnType<typeof stubLine>, logged: [] as string[] };
/// The jobs the test in progress has started, so that none is still running when the next test begins.
let running: { tenant: string; taskId: string }[] = [];

export async function begin(): Promise<void> {
  expect((await setFlags({ buddyChat: true, chatJobs: true, officeInbound: true, officeCloud: true, officeExternalWrites: true })).status)
    .toBe(200);
  seen.line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
  seen.logged = [];
  running = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      seen.logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
}

export async function finish(): Promise<void> {
  // A job that started has its task, unless the test deleted the workspace it was in.
  for (const { tenant, taskId } of running) if (await jobRead(tenant, taskId)) await ended(tenant, taskId);
  vi.restoreAllMocks();
}

/// A provider that answers `answer` (a text, or a value written as JSON), or throws `failure`, and keeps each request.
export function scripted(answer: unknown, failure?: ProviderError) {
  const provider = {
    id: "scripted",
    missing: null as string | null,
    asked: [] as ChatRequest[],
    async complete(request: ChatRequest): Promise<ChatResult> {
      provider.asked.push(structuredClone(request));
      if (failure) throw failure;
      return { text: typeof answer === "string" ? answer : JSON.stringify(answer), stopReason: "end_turn",
        usage: { inputTokens: 500, outputTokens: 12 } };
    },
  };
  return provider satisfies ModelProvider;
}

/// The same, with an answer that waits for the test: `reached` settles once the provider was asked, and `release` lets it answer.
export function held(answer: unknown) {
  const inner = scripted(answer);
  const reached = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const complete = async (request: ChatRequest): Promise<ChatResult> => {
    reached.resolve();
    await gate.promise;
    return inner.complete(request);
  };
  return { provider: { id: inner.id, missing: null, complete } satisfies ModelProvider, asked: inner.asked, reached: reached.promise,
    release: () => gate.resolve() };
}

/// A provider that does `meanwhile` before it answers, so a test can change something while the model is reading.
export function whileReading(answer: unknown, meanwhile: () => Promise<unknown>): ModelProvider & { asked: ChatRequest[] } {
  const inner = scripted(answer);
  return { id: inner.id, missing: null, asked: inner.asked, complete: async (request) => {
    await meanwhile();
    return inner.complete(request);
  } };
}

export type Asking = { shop: Shop; headers: { authorization: string }; accountId: string };
export type Press = { requestId: string; expectedShop: string; words: string; thread?: string | null };
export type Chat = { id: string; title: string; messageCount: number; companion?: true; segment?: number };
export type ChatLine = { id: string; from: "owner" | "buddy"; text: string; at: string; seenAt?: string;
  job?: { kind: string; member: string; taskId: string } };
type Reading = { job?: { kind: string; member: string; customer?: { name: string | null; messageId: string } }; unclear?: string;
  found?: number; name?: string; costSatang?: number; taskId?: string; already?: boolean; error?: string;
  thread?: Chat; message?: ChatLine; answer?: ChatLine; notKept?: string };
export type Options = Omit<ChatJobsOptions, "provider"> & { env?: typeof bindings; flags?: ChatJobsFlags; path?: string; method?: string };

export const requestId = () => `press-${crypto.randomUUID()}`;
/// One press of Send with these words, in the chat `thread` names, or in none.
export const press = (one: Asking, words: string, thread?: string | null): Press => ({ requestId: requestId(),
  expectedShop: one.shop.tenant, words, ...(thread === undefined ? {} : { thread }) });
/// What an answer about a started job has beside the job: the chat it was asked in, the owner's words there and the line that
/// says who has it. What is in them is chat-jobs-kept.test.ts's to say.
export const inItsChat = { thread: expect.any(Object), message: expect.any(Object), answer: expect.any(Object) };

export async function askingShop(consent = true, name = "Northlight Studio"): Promise<Asking> {
  const shop = await setupShop(name);
  const owner = await linkedOwner(shop);
  if (consent) await shopConsents(shop.tenant);
  return { shop, headers: owner.headers, accountId: owner.accountId };
}

/// The route called as the Worker calls it, with a provider of the test's and every switch on unless the test says.
export async function post(headers: Record<string, string>, payload: unknown, provider: ModelProvider, options: Options = {}) {
  const { env = bindings, flags, path = CHAT_JOBS_PATH, method = "POST", ...given } = options;
  const request = new Request(`https://api.manut.test${path}`, { method, headers: { ...headers, "content-type": "application/json" },
    ...(method === "GET" ? {} : { body: typeof payload === "string" ? payload : JSON.stringify(payload) }) });
  const response = await chatJobsRoute(request, new URL(request.url), env,
    flags ?? (async () => ({ buddyChat: true, chatJobs: true, officeCloud: true })), { provider, ...given });
  expect(response).not.toBeNull();
  const raw = await response!.text();
  const body = JSON.parse(raw) as Reading & Record<string, unknown>;
  if (response!.ok && body.taskId !== undefined) running.push({ tenant: (payload as Press).expectedShop, taskId: body.taskId });
  return { status: response!.status, body, raw, headers: response!.headers };
}

export const ask = (one: Asking, words: string, provider: ModelProvider, options: Options = {}) =>
  post(one.headers, press(one, words), provider, options);

/// Has the job this press may start ask `provider` for its member's answer: the run takes it from its own object, which is named
/// by the job's task. Answers the task's id. A job with no provider set ends `not_configured`, as the test Worker has no key.
export async function runsWith(sent: Press, provider: ModelProvider): Promise<string> {
  const taskId = await jobTaskId(sent.expectedShop, sent.requestId);
  await runInDurableObject(bindings.JOB_RUN.get(bindings.JOB_RUN.idFromName(taskId)), (instance: JobRunObject) => {
    instance.provider = provider;
  });
  return taskId;
}

export type JobRead = { task: TaskDocJSON; events: TaskEventJSON[]; attempts: AttemptJSON[]; drafts: DraftJSON[]; actions: unknown[];
  requests: unknown[] };

/// A job's task as the workspace's export carries it, or null when there is none.
export async function jobRead(tenant: string, taskId: string): Promise<JobRead | null> {
  const response = await taskStub(taskId).fetch(new Request("https://task/export", { headers: { "x-tenant": tenant } }));
  if (response.status === 404) return null;
  expect(response.status).toBe(200);
  return (await response.json()) as JobRead;
}

/// The job once it has started and every attempt at it has ended. Its log says that it started, as the retention sweep may have
/// deleted the attempts.
export async function ended(tenant: string, taskId: string): Promise<JobRead> {
  return waitUntil(async () => {
    const read = await jobRead(tenant, taskId);
    expect(read?.events.map((event) => event.via)).toContainEqual(expect.stringMatching(/^attempt:claim:/));
    expect(read!.attempts.some((attempt) => attempt.status === "active")).toBe(false);
    return read!;
  }, { timeout: 5_000 });
}

/// The ids of the workspace's tasks, which is every job it has.
export async function tasksOf(tenant: string): Promise<string[]> {
  const response = await tenantCall(bindings, tenant, `/index?tenant=${encodeURIComponent(tenant)}`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { taskIds: string[] }).taskIds;
}

type Usage = { counts: { ok: number; failed: number; refused: number }; calls: { model: string; feature: string; outcome: string }[]; holds: unknown[] };

export async function usage(tenant: string): Promise<Usage> {
  const read = await admin<Usage>("GET", `/v1/admin/model/usage?tenant=${encodeURIComponent(tenant)}`);
  expect(read.status).toBe(200);
  return read.body;
}

/// What the workspace's own object keeps under `prefix`.
export async function kept<T = unknown>(tenant: string, prefix = ""): Promise<[string, T][]> {
  const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));
  return runInDurableObject(object, async (_instance, state) => [...(await state.storage.list<T>({ prefix })).entries()]);
}

/// The readings the shop's hour holds, by the press each was for.
export async function hour(tenant: string): Promise<string[]> {
  const found = await kept<{ id: string; at: number }[]>(tenant, "chat-job-hour:");
  return found.flatMap(([, readings]) => readings.map((one) => one.id));
}

/// Nothing was asked of the model, held, refused at the cap, counted in the hour or started for the shop.
export async function untouched(tenant: string, provider: { asked: ChatRequest[] }): Promise<void> {
  expect(provider.asked).toEqual([]);
  const read = await usage(tenant);
  expect(read.counts).toEqual({ ok: 0, failed: 0, unreadable: 0, abandoned: 0, refused: 0 });
  expect(read.calls).toEqual([]);
  expect(read.holds).toEqual([]);
  expect(await hour(tenant)).toEqual([]);
  expect((await tasksOf(tenant)).filter((id) => id.startsWith("worker-task-"))).toEqual([]);
}

async function pilotWrite<T>(shop: Shop, path: string, body: Record<string, unknown>): Promise<T> {
  const written = await tenantCall(bindings, shop.tenant, path, { method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" }, body: JSON.stringify({ tenant: shop.tenant, ...body }) });
  expect(written.status, path).toBe(200);
  return (await written.json()) as T;
}

/// Messages from customers, oldest first, stored as the LINE webhook stores one delivery; answers their ids in that order.
export async function write(shop: Shop, messages: [customer: string, text: string][], connectionId = shop.connectionId): Promise<string[]> {
  const { created } = await pilotWrite<{ created: { id: string }[] }>(shop, "/pilot/messages", { connectionId,
    events: messages.map(([lineUserId, text]) => ({ webhookEventId: crypto.randomUUID(), lineUserId, text })) });
  expect(created).toHaveLength(messages.length);
  return created.map((one) => one.id);
}

export const named = (shop: Shop, lineUserId: string, displayName: string) => pilotWrite(shop, "/pilot/names", { lineUserId, displayName });

/// A reply proposed to a message, as the pilot's flow records one on it.
export const proposed = (shop: Shop, messageId: string) => pilotWrite(shop, "/pilot/replies", { taskId: `task-${crypto.randomUUID()}`,
  actionId: `action-${crypto.randomUUID()}`, messageId, proposedAt: "2026-12-26T01:00:00.000Z", expiresAt: "2026-12-27T01:00:00.000Z",
  expectedReplyActionId: null });

/// The owner taking back the workspace's consent to cloud work.
export const consentWithdrawn = (tenant: string) => tenantCall(bindings, tenant, "/consent", { method: "POST",
  headers: { "content-type": "application/json" }, body: JSON.stringify({ tenant, cloudWork: false }) });

/// An object nobody may reach for: a route that names one, or asks for it, fails there.
export const untouchable = { idFromName: () => { throw new Error("the route reached an object it must not"); },
  get: () => { throw new Error("the route reached an object it must not"); } } as unknown as DurableObjectNamespace;

/// The Worker's bindings, doing `then` once the workspace's object has answered a request to `pathname`, so a test can change
/// something between two steps of one request, or lose the answer by throwing.
export const after = (pathname: string, then: () => Promise<unknown>) => around(pathname, async () => undefined, then);
/// The same, doing `first` before the request reaches the object.
export const before = (pathname: string, first: () => Promise<unknown>) => around(pathname, first, async () => undefined);

function around(pathname: string, first: () => Promise<unknown>, then: () => Promise<unknown>): typeof bindings {
  return { ...bindings, TENANT: {
    idFromName: (id: string) => bindings.TENANT.idFromName(id),
    get: (id: DurableObjectId) => ({ fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const here = new URL(request.url).pathname === pathname;
      if (here) await first();
      const answer = await bindings.TENANT.get(id).fetch(request);
      if (here) await then();
      return answer;
    } }),
  } as unknown as DurableObjectNamespace };
}
