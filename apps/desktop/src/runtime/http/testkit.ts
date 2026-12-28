// Fakes for the connected runtime's tests: an API that answers by method and path and records every request, a
// keychain that keeps one value in memory, and the disk that keeps the last good read with the key it is sealed with.
// They stand where the desktop shell's `api_request`, `api_session_*` and `shop_cache_*` commands stand in the app
// (shell.ts), so the tests run without a shell or a network.
import { createCipheriv, createDecipheriv, webcrypto } from "node:crypto";
import { openTransition, decideTransition, isNightWindow, type ApprovalRecord, decodeDecision, decodeRecord, encodeRecord, encodeStanding } from "@manut/approval-core";
import { isCharacterId } from "@manut/character-agents";
import { createRoutine, describeTrigger, nextRun, type ActionKind, type Trigger } from "@manut/routine-rules";
import { confirm as confirmFact, correct as correctFact, emptyState, forget as forgetFact, notUsedReason, pick as pickFact, propose, remember as rememberFact, type Fact, type FactSource, type MemoryState, type Result } from "@manut/shop-memory";
import { vi } from "vitest";
import { cacheKey, encodeSnapshot, NoKeychain, openFile, sealFile, type CacheStore } from "./cache";
import { TICKET_PROTOCOL, type FeedSocket } from "./feed";
import { importSealKey } from "./seal";
import { ApiSession } from "./session";
import type { FetchLike, SessionVault } from "./shell";
import { LinkDown, VaultUnavailable } from "./shell";
import { readShop } from "./shop";

export const ORIGIN = "https://dev.manut.xyz";

/** Every op that writes. Each answers `offline` while only a kept read is shown (an ask, and an answer to one of Buddy's questions,
 *  says "Connect to answer this"); while connected, `approval.respond` answers through the decide route and `clarify.respond`
 *  through the questions route (`ownerQuestionRoutes`), and every other one answers `not_yet`. */
export const WRITE_OPS = [
  "chat.send",
  "chat.steer",
  "approval.respond",
  "clarify.respond",
  "chat.set_model",
  "chat.attach",
  "folder.open",
  "folder.close",
  "folder.resume",
  "thread.create",
  "thread.remove",
  "bots.rename",
  "bots.set_avatar",
  "bots.restart",
  "automations.add",
  "automations.pause",
  "automations.resume",
  "automations.remove",
  "plugins.inspect",
  "plugins.install",
  "plugins.toggle",
  "plugins.update",
  "plugins.reload",
  "plugins.remove",
  "peers.probe",
  "peers.attach",
  "peers.detach",
  "accounts.add",
  "accounts.set_active",
  "accounts.remove",
  "accounts.label",
  "accounts.discard",
  "jobs.stop",
  "team.pause",
  "team.resume",
  "team.pauseMember",
  "team.resumeMember",
  "memory.remember",
  "memory.confirm",
  "memory.pick",
  "memory.correct",
  "memory.forget",
  "routine.create",
  "routine.pause",
  "routine.resume",
  "routine.removal",
  "routine.removalDecision",
  "routine.allowNightReplies",
  "routine.stopNightReplies",
  "routine.remove",
] as const;


export interface Recorded {
  method: string;
  url: string;
  /** the path without the query */
  path: string;
  bearer: string | null;
  body: unknown;
}

/** One answer: a status with a JSON body (or raw text), or no answer at all: `unsent`, the API was never reached (a request that never got
 *  there is kept in `calls` all the same, as what was tried); `offline`, the request may have arrived; `failed`, the shell could not make it. */
export type FakeAnswer = { status: number; json?: unknown; text?: string } | "unsent" | "offline" | "failed";

export interface FakeApi {
  fetch: FetchLike;
  calls: Recorded[];
  /** Answers `method path` with these, one per request, the last one again for every later request. */
  on(method: string, path: string, ...answers: (FakeAnswer | ((req: Recorded) => FakeAnswer))[]): FakeApi;
  /** The requests made to `method path`. */
  to(method: string, path: string): Recorded[];
  /** Holds back the answer of the next request to `method path` that `when` accepts (any, without it): the API handles it on arrival, as
   *  it would, and only its answer waits until `release` is called. For a test about answers that arrive out of order. */
  hold(method: string, path: string, when?: (req: Recorded) => boolean): { release(): void };
  /** Loses the answers of the next `times` requests to `method path`: the API handles each on arrival, as it would, and the connection drops
   *  before its answer. For a test about something that was done and not heard of. */
  lose(method: string, path: string, times?: number): void;
  /** The text the API answered `req` with, for a test that checks what was sent back and not only what was asked. */
  replyTo(req: Recorded): string | undefined;
}

export function fakeApi(): FakeApi {
  const calls: Recorded[] = [];
  const replies = new WeakMap<Recorded, string>();
  const routes = new Map<string, (FakeAnswer | ((req: Recorded) => FakeAnswer))[]>();
  const holds: { key: string; when: (req: Recorded) => boolean; gate: Promise<void> }[] = [];
  const losses = new Map<string, number>();
  const api: FakeApi = {
    calls,
    hold(method, path, when = () => true) {
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      holds.push({ key: `${method} ${path}`, when, gate });
      return { release };
    },
    lose(method, path, times = 1) {
      losses.set(`${method} ${path}`, times);
    },
    replyTo: (req) => replies.get(req),
    on(method, path, ...answers) {
      routes.set(`${method} ${path}`, answers);
      return api;
    },
    to: (method, path) => calls.filter((c) => c.method === method && c.path === path),
    fetch: async (url, init) => {
      const u = new URL(url);
      const auth = init.headers.authorization ?? init.headers.Authorization;
      const req: Recorded = {
        method: init.method,
        url,
        path: u.pathname,
        bearer: auth?.startsWith("Bearer ") ? auth.slice(7) : null,
        body: init.body === undefined ? undefined : JSON.parse(init.body),
      };
      calls.push(req);
      const queue = routes.get(`${req.method} ${req.path}`);
      if (!queue?.length) return { status: 404, text: async () => JSON.stringify({ error: "not_found" }) };
      const next = queue.length > 1 ? queue.shift()! : queue[0];
      const answer = typeof next === "function" ? next(req) : next;
      if (typeof answer === "string") throw answer === "unsent" ? new LinkDown("offline", true) : new LinkDown(answer);
      const body = answer.text ?? JSON.stringify(answer.json ?? {});
      const key = `${req.method} ${req.path}`;
      // counted as the request comes, so one that comes later never takes the loss of one whose answer is held back
      const lost = losses.get(key) ?? 0;
      if (lost > 0) losses.set(key, lost - 1);
      const held = holds.findIndex((h) => h.key === key && h.when(req));
      if (held >= 0) await holds.splice(held, 1)[0].gate;
      if (lost > 0) throw new LinkDown("offline");
      replies.set(req, body);
      return { status: answer.status, text: async () => body };
    },
  };
  return api;
}

/** What `/v1/auth/exchange` and `/v1/auth/refresh` answer, numbered so a test can tell one pair from the next. */
export function tokens(n: number, tenant = "apple:owner-1") {
  return { accessToken: `access-${n}`, refreshToken: `refresh-${n}`, csrf: `csrf-${n}`, expiresIn: 3600, tenant };
}

/** A keychain item in memory. `refuse` makes the next calls fail as a locked keychain would; `missing` makes it a
 *  shell with no keychain. */
export function memoryVault(value: string | null = null): SessionVault & { value: string | null; refuse: boolean; missing: boolean } {
  const vault = {
    value,
    refuse: false,
    missing: false,
    check() {
      if (vault.missing) throw new VaultUnavailable();
      if (vault.refuse) throw new Error("keychain");
    },
    async read() {
      vault.check();
      return vault.value;
    },
    async write(v: string) {
      vault.check();
      vault.value = v;
    },
    async clear() {
      vault.check();
      vault.value = null;
    },
  };
  return vault;
}

/** 32 bytes as the shell gives a key: 64 lowercase hex digits. */
export const hexOf = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/** A key the shell would give, made at run time: random, never written in a test. */
export const newSealKey = () => hexOf(crypto.getRandomValues(new Uint8Array(32)));

/** The key the tests' keychain holds unless a test gives another: made once per test file, when it runs. */
export const TEST_SEAL_KEY = newSealKey();

/** `plain` (encodeSnapshot's) sealed as the page writes it to disk for `origin` and `tenant`, with `key`. */
export async function sealedFile(plain: string, origin = ORIGIN, tenant = "apple:owner-1", key = TEST_SEAL_KEY): Promise<string> {
  return sealFile(plain, (await importSealKey(key))!, origin, tenant);
}

/** What a file the page wrote holds, opened with `key` for `origin` and `tenant`. Throws when it does not open. */
export async function openedFile(text: string, origin = ORIGIN, tenant = "apple:owner-1", key = TEST_SEAL_KEY): Promise<string> {
  const plain = await openFile(text, (await importSealKey(key))!, origin, tenant);
  if (plain === null) throw new Error("the file does not open with that key for that shop");
  return plain;
}

/** What every file `store` keeps holds, opened with the key its keychain holds now, for `origin` and `tenant`: what a
 *  test looks through for words that must never be kept. */
export async function keptPlain(store: { files: Map<string, string>; key: string | null }, origin = ORIGIN, tenant = "apple:owner-1"): Promise<string[]> {
  if (!store.files.size) return [];
  if (!store.key) throw new Error("files kept with no key to open them");
  return Promise.all([...store.files.values()].map((text) => openedFile(text, origin, tenant, store.key!)));
}

/** Web Crypto as the page uses it to seal the kept read, AES-GCM, done by Node's own cipher and answered at once, for
 *  the tests that move a fake clock by hand. Node's Web Crypto finishes AES-GCM on its thread pool, which a fake clock
 *  never waits for, so a read kept or looked at during a tick would land after the test looked. Every other call is
 *  Node's Web Crypto. seal.test.ts checks that it seals and opens byte for byte as Web Crypto does; seal.test.ts and
 *  cache.test.ts themselves use the real one. */
export function microtaskCrypto(): Crypto {
  const real = webcrypto as unknown as Crypto;
  const keys = new WeakMap<object, Buffer>();
  const bytes = (b: BufferSource) => (ArrayBuffer.isView(b) ? Buffer.from(b.buffer, b.byteOffset, b.byteLength) : Buffer.from(b));
  const owned = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const keyOf = (key: CryptoKey) => {
    const raw = keys.get(key);
    if (!raw) throw new DOMException("not a key of this stand-in", "InvalidAccessError");
    return raw;
  };
  const aesGcm = (alg: unknown) => {
    const a = alg as AesGcmParams;
    if (a.name !== "AES-GCM" || (a.tagLength ?? 128) !== 128) throw new DOMException("only AES-GCM with a 128-bit tag", "NotSupportedError");
    return a;
  };
  const subtle = {
    async importKey(format: string, data: BufferSource, alg: AlgorithmIdentifier, extractable: boolean, usages: KeyUsage[]) {
      if (format !== "raw" || (alg as Algorithm).name !== "AES-GCM") throw new DOMException("only a raw AES-GCM key", "NotSupportedError");
      const raw = Buffer.from(bytes(data));
      if (raw.length !== 32) throw new DOMException("not a 256-bit key", "DataError");
      const key = { type: "secret", extractable, algorithm: { name: "AES-GCM", length: 256 }, usages: [...usages] };
      keys.set(key, raw);
      return key as unknown as CryptoKey;
    },
    async encrypt(alg: AlgorithmIdentifier, key: CryptoKey, data: BufferSource) {
      const a = aesGcm(alg);
      const cipher = createCipheriv("aes-256-gcm", keyOf(key), bytes(a.iv), { authTagLength: 16 });
      if (a.additionalData) cipher.setAAD(bytes(a.additionalData));
      return owned(Buffer.concat([cipher.update(bytes(data)), cipher.final(), cipher.getAuthTag()]));
    },
    async decrypt(alg: AlgorithmIdentifier, key: CryptoKey, data: BufferSource) {
      const a = aesGcm(alg);
      const sealed = bytes(data);
      if (sealed.length < 16) throw new DOMException("The operation failed for an operation-specific reason", "OperationError");
      const decipher = createDecipheriv("aes-256-gcm", keyOf(key), bytes(a.iv), { authTagLength: 16 });
      if (a.additionalData) decipher.setAAD(bytes(a.additionalData));
      decipher.setAuthTag(sealed.subarray(sealed.length - 16));
      try {
        return owned(Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]));
      } catch {
        // what Web Crypto raises when GCM's check fails
        throw new DOMException("The operation failed for an operation-specific reason", "OperationError");
      }
    },
  };
  return {
    getRandomValues: real.getRandomValues.bind(real),
    randomUUID: real.randomUUID.bind(real),
    subtle: subtle as unknown as SubtleCrypto,
  };
}

/** One stand-in for a whole test file, so a key one test imported (a `ShopCache` the page keeps for its life holds its
 *  key) still works in the next. */
const MICROTASK_CRYPTO = microtaskCrypto();

/** Puts `microtaskCrypto` where the page's code finds Web Crypto, for a test file whose tests move a fake clock by hand;
 *  `vi.unstubAllGlobals` takes it away. */
export function useMicrotaskCrypto(): void {
  vi.stubGlobal("crypto", MICROTASK_CRYPTO);
}

/** The shell's saved-read commands in memory, with a log of the calls, and the keychain's key the read is sealed with
 *  (`key`, the tests' own unless given; null when the keychain holds none). Like the shell's, it keeps the one read of
 *  the one signed-in shop: a write replaces whatever was kept. `refuse` makes every call to the disk fail, as a full or
 *  unreadable disk would; `lockedKeychain` makes the key's calls fail, as a locked keychain or a denied prompt would;
 *  `noKeychain` makes them answer as on a computer with no keychain. The key's calls are logged apart (`keyCalls`), so
 *  the order of the disk's own reads as before. */
export function memoryCacheStore(
  files: Record<string, string> = {},
  key: string | null = TEST_SEAL_KEY,
): CacheStore & { files: Map<string, string>; calls: string[]; refuse: boolean; key: string | null; keyCalls: string[]; lockedKeychain: boolean; noKeychain: boolean } {
  const store = {
    files: new Map(Object.entries(files)),
    calls: [] as string[],
    refuse: false,
    key,
    keyCalls: [] as string[],
    lockedKeychain: false,
    noKeychain: false,
    async sealKey(make: boolean) {
      store.keyCalls.push(make ? "make" : "look");
      if (store.noKeychain) throw new NoKeychain();
      if (store.lockedKeychain) throw new Error("keychain");
      if (store.key === null && make) store.key = newSealKey();
      return store.key;
    },
    async dropSealKey() {
      store.keyCalls.push("drop");
      if (store.noKeychain) throw new NoKeychain();
      if (store.lockedKeychain) throw new Error("keychain");
      store.key = null;
    },
    async write(key: string, text: string) {
      store.calls.push("write");
      if (store.refuse) throw new Error("disk");
      store.files.clear();
      store.files.set(key, text);
    },
    async read(key: string) {
      store.calls.push("read");
      if (store.refuse) throw new Error("disk");
      return store.files.get(key) ?? null;
    },
    async clear() {
      store.calls.push("clear");
      if (store.refuse) throw new Error("disk");
      store.files.clear();
    },
  };
  return store;
}

// ---- what the API answers, in the shapes apps/api writes (task-object.ts, schedule-object.ts, inbound.ts) ----------

export const T0 = Date.UTC(2026, 10, 23, 1, 0, 0);
export const iso = (ms: number) => new Date(ms).toISOString();

/** One action proposal: a LINE reply waiting for the owner. */
export function actionJson(over: Record<string, unknown> = {}) {
  return {
    id: "action-1",
    tenant: "apple:owner-1",
    connectionId: "conn-1",
    providerAccountId: "channel-1",
    operationType: "line.message.push",
    targetResourceId: "bot-user-1",
    resourceScope: ["bot-user-1"],
    payload: { text: "Your order ships tomorrow morning." },
    payloadHash: "hash",
    recipients: ["U-customer"],
    grantRevision: 0,
    proposedAt: iso(T0 + 90_000),
    expiresAt: iso(T0 + 24 * 3600_000),
    state: "proposed",
    ...over,
  };
}

/** One task as the shop's records hold it, in the shape of an entry of `GET /v1/tenant/export`'s `tasks`: the document,
 *  its event log, its actions and attempts. The task list carries what `listedJson` keeps of it. */
export function taskJson(over: { task?: Record<string, unknown>; actions?: Record<string, unknown>[]; [k: string]: unknown } = {}) {
  const { task, actions, ...rest } = over;
  return {
    task: {
      id: "task-1",
      title: "Reply to Khun Mali",
      objective: "Answer her question about delivery",
      state: "waitingForAuthorization",
      location: "cloud",
      funding: "managedAI",
      criteria: [],
      updatedAt: iso(T0 + 120_000),
      tenantId: "apple:owner-1",
      schema: 1,
      rev: 3,
      ...task,
    },
    events: [
      { seq: 1, kind: "created", at: iso(T0), rev: 1, via: "put" },
      { seq: 2, kind: "state", at: iso(T0 + 60_000), from: "queued", to: "running", rev: 2 },
    ],
    eventFloor: 0,
    actions: actions ?? [actionJson()],
    attempts: [],
    attemptsTruncated: false,
    ...rest,
  };
}

export function scheduleJson(over: Record<string, unknown> = {}) {
  return {
    id: "sched-1",
    tenant: "apple:owner-1",
    roleId: "buddy",
    name: "Morning brief",
    prompt: "Tell me what came in overnight",
    hour: 8,
    minute: 30,
    weekdays: [2, 3, 4, 5, 6],
    timeZone: "Asia/Bangkok",
    funding: "managedAI",
    enabled: true,
    hasSchedulingConsent: true,
    revision: 2,
    nextFire: T0 + 3600_000,
    createdAt: iso(T0 - 86_400_000),
    ...over,
  };
}

export function attentionJson(over: Record<string, unknown> = {}) {
  return { id: "att-1", connectionId: "conn-2", eventType: "linear.issue.update", issueId: "issue-9", receivedAt: iso(T0 + 30_000), ...over };
}

/** The keychain's session for ORIGIN, signed in at `now`. */
export function storedSession(now: number, over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    v: 1,
    origin: ORIGIN,
    tenant: "apple:owner-1",
    deviceId: "device-1",
    accessToken: "access-1",
    refreshToken: "refresh-1",
    accessExpiresAt: now + 3600_000,
    signedInAt: now,
    ...over,
  });
}

/** What every request the API opens offers: approve or decline the exact action (`JOB_REQUEST_OPTIONS` in task-object.ts). */
export const OPTIONS = [
  { id: "approve", label: "Approve", effect: "approve" },
  { id: "decline", label: "Decline", effect: "decline" },
];

/** What a LINE reply's request names (`replyRequest` in task-object.ts, `ReplyDetail` in docs/pilot-api.md). */
export function replyDetail(id = "action-1", text = "Your order ships tomorrow morning.") {
  return { actionId: id, operationType: "line.message.push", targetResourceId: "bot-user-1", recipient: "U-customer", text, payloadHash: "hash" };
}

export interface ApprovalOver {
  id?: string;
  taskId?: string;
  kind?: string;
  revision?: number;
  status?: string;
  options?: unknown[];
  detail?: unknown;
  createdAt?: number;
  expiresAt?: number;
  attemptId?: string;
  decision?: Record<string, unknown>;
  standing?: Record<string, unknown>;
  passedOn?: Record<string, unknown>;
}

/** One entry of `GET /v1/approvals`: a request and where it stands, as approval-core's wire JSON, encoded the way the API
 *  encodes it (`encodeRecord(decodeRecord(record))` in approvals.ts). By default a LINE reply waiting for the owner. */
export function approvalJson(over: ApprovalOver = {}) {
  const id = over.id ?? "action-1";
  const request = {
    id,
    kind: over.kind ?? "reply",
    options: over.options ?? OPTIONS,
    revision: over.revision ?? 1,
    createdAt: over.createdAt ?? T0 + 90_000,
    expiresAt: over.expiresAt ?? T0 + 24 * 3600_000,
    ...(over.attemptId ? { attemptId: over.attemptId } : {}),
    detail: over.detail ?? replyDetail(id),
  };
  return {
    taskId: over.taskId ?? "task-1",
    record: encodeRecord(decodeRecord({ status: over.status ?? "pending", request, ...(over.decision ? { decision: over.decision } : {}) })),
    standing: over.standing ?? encodeStanding({ state: "open", reason: "waiting" }),
    ...(over.passedOn ? { passedOn: over.passedOn } : {}),
  };
}

/** How a request stopped waiting: decided, taken back, run out of time, or ended with the work that asked it (approval-core's standing). */
export type Settled = "decided" | "withdrawn" | "expired" | "attempt_ended" | "turn_ended" | "not_found";

/** One entry of `GET /v1/approvals?state=recent`: a request that stopped waiting, as the API lists it (approvals.ts `listApprovals`), the
 *  record and the standing approval-core gives it. `decided` is by the owner's own session, approving, unless `by`, `role`, `option` and `at`
 *  say otherwise; `withdrawn` and `expired` carry their time in `at`. */
export function settledJson(how: Settled, over: ApprovalOver & { by?: string; role?: string; option?: string; at?: number } = {}) {
  const { by, role, option, at, ...entry } = over;
  const id = entry.id ?? "action-1";
  if (how === "decided") {
    const decision = { requestId: id, optionId: option ?? "approve", seenRevision: entry.revision ?? 1, decidedBy: by ?? "owner-session", role: role ?? "owner", decidedAt: at ?? T0 + 300_000 };
    return approvalJson({ ...entry, status: "decided", decision, standing: encodeStanding({ state: "decided", reason: "decided", decision: decodeDecision(decision) }) });
  }
  if (how === "withdrawn") return approvalJson({ ...entry, status: "withdrawn", standing: { state: "superseded", reason: "withdrawn" } });
  if (how === "expired") return approvalJson({ ...entry, standing: encodeStanding({ state: "expired", reason: "expired", expiredAt: at ?? T0 + 24 * 3600_000 }) });
  return approvalJson({ ...entry, standing: { state: "superseded", reason: how } });
}

/** The open requests the API lists for these tasks' LINE replies: one per reply still proposed and not past its
 *  expiry, as the task object opens a request with every reply and lists one stored before that as the request it would
 *  have opened (docs/pilot-api.md, "Approvals for a session"). */
function openReplies(tasks: unknown[], now: number) {
  return tasks.flatMap((entry) => {
    const { task, actions } = entry as { task: { id: string }; actions?: Record<string, unknown>[] };
    return (actions ?? [])
      .filter((a) => a.operationType === "line.message.push" && a.state === "proposed" && Date.parse(String(a.expiresAt)) > now)
      .map((a) =>
        approvalJson({
          id: String(a.id),
          taskId: task.id,
          createdAt: Date.parse(String(a.proposedAt)),
          expiresAt: Date.parse(String(a.expiresAt)),
          detail: replyDetail(String(a.id), String((a.payload as { text?: unknown }).text)),
        }),
      );
  });
}

/** What the task list carries of one task (`taskJson`'s shape), as apps/api's task object builds it (task-listing.ts): its
 *  document and its actions whole, its runs without their steps, fencing tokens and revisions, the first 200 of them as
 *  the export keeps them, its newest draft, and from its log only the entries the lists read: the one that made it, each
 *  run's claim, and each handoff note and spend report a run made. */
export function listedJson(entry: unknown): Record<string, unknown> {
  const e = (entry && typeof entry === "object" ? entry : {}) as Record<string, any>;
  const reads = (ev: any) => ev?.kind === "created" || (ev?.via ?? "").startsWith("attempt:claim:") ||
    (ev?.kind === "agent" && !!ev.event && typeof ev.event === "object" && !Array.isArray(ev.event) && (ev.event.type === "handoffNote" || ev.event.type === "spend"));
  const runs: any[] = Array.isArray(e.attempts) ? e.attempts : [];
  const pick = (a: any) => Object.fromEntries(["id", "executorId", "status", "outcome", "reason", "finishedAt", "deadline", "leaseUntil"].filter((k) => a?.[k] !== undefined).map((k) => [k, a[k]]));
  const drafts = [...(Array.isArray(e.drafts) ? e.drafts : [])].sort((a: any, b: any) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return {
    task: e.task,
    events: (Array.isArray(e.events) ? e.events : []).filter(reads),
    actions: Array.isArray(e.actions) ? e.actions : [],
    attempts: runs.slice(0, 200).map(pick),
    attemptsTruncated: runs.length > 200,
    drafts: drafts.slice(-1),
  };
}

/** `GET /v1/tasks` over a shop's tasks (`taskJson`'s shape, oldest first as the shop's index holds them), as apps/api answers
 *  it (task-list.ts): newest first, at most `limit` (25 when the query does not say, never more), from just after the task
 *  the cursor names, and the cursor of the next page. */
export function taskPage(tasks: readonly unknown[], req: Recorded): FakeAnswer {
  const url = new URL(req.url);
  const raw = url.searchParams.get("limit");
  const limit = raw === null ? 25 : /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) return { status: 400, json: { error: "invalid_limit" } };
  const newest = [...tasks].reverse();
  const ids = newest.map((t) => (t as { task?: { id?: unknown } } | null)?.task?.id);
  const cursor = url.searchParams.get("cursor");
  let start = 0;
  if (cursor !== null) {
    const at = ids.indexOf(cursor);
    if (at < 0) return { status: 400, json: { error: "invalid_cursor" } };
    start = at + 1;
  }
  const looked = newest.slice(start, start + limit);
  const end = start + looked.length;
  return { status: 200, json: { tasks: looked.map(listedJson), next: end < newest.length ? (ids[end - 1] ?? null) : null } };
}

/** `GET /v1/approvals` as apps/api answers it: `state` names the list (`open`, or `recent` for the ones that stopped waiting) and says which
 *  it is in the answer; any other is 400 `invalid_state`. */
function approvalsListing(url: URL, open: unknown[], recent: Recent): FakeAnswer {
  const state = url.searchParams.get("state");
  if (state !== "open" && state !== "recent") return { status: 400, json: { error: "invalid_state" } };
  // a recent list that is an answer instead of entries is that answer, to test what the app does when the read goes wrong
  if (state === "recent" && !Array.isArray(recent)) return recent;
  return { status: 200, json: { state, approvals: state === "open" ? open : recent } };
}

/** What `GET /v1/approvals?state=recent` answers: the entries it lists (`settledJson`), or the answer itself (a refusal, no answer at all,
 *  anything). */
export type Recent = unknown[] | FakeAnswer;

/** Serves the four routes a read of the shop makes. Without `approvals`, the open approvals are the tasks' LINE replies
 *  still waiting, as the API would list them. Later calls to `api.on` replace one of them. */
export function serveShop(api: FakeApi, over: { tasks?: unknown[]; schedules?: unknown[]; attention?: unknown[]; approvals?: unknown[]; recent?: Recent } = {}): FakeApi {
  const tasks = over.tasks ?? [taskJson()];
  return api
    .on("GET", "/v1/tasks", (req) => taskPage(tasks, req))
    .on("GET", "/v1/schedules", { status: 200, json: { schedules: over.schedules ?? [scheduleJson()] } })
    .on("GET", "/v1/inbound/attention", { status: 200, json: { items: over.attention ?? [attentionJson()] } })
    .on("GET", "/v1/approvals", (req) => approvalsListing(new URL(req.url), over.approvals ?? openReplies(tasks, Date.now()), over.recent ?? []));
}

/** The desktop shell's commands in memory, stood in `window.__TAURI_INTERNALS__` as the app's shell stands: the API
 *  through the fake, the keychain item, and the saved read. Every call is logged with its arguments. */
export function desktopShell(api: FakeApi, store: ReturnType<typeof memoryCacheStore>, keychain: string | null) {
  const calls: { cmd: string; args: Record<string, any> }[] = [];
  let answered = 0;
  let item = keychain;
  const invoke = async (cmd: string, args: Record<string, any> = {}) => {
    calls.push({ cmd, args });
    switch (cmd) {
      case "api_request": {
        try {
          const answer = await api.fetch(args.url, { method: args.method, headers: args.bearer ? { authorization: `Bearer ${args.bearer}` } : {}, ...(args.body ? { body: args.body } : {}) });
          const body = await answer.text();
          answered += 1;
          return { status: answer.status, body };
        } catch (e) {
          throw e instanceof LinkDown && e.kind === "offline" ? "offline" : "failed";
        }
      }
      case "api_session_read":
        return item;
      case "api_session_write":
        item = args.value;
        return null;
      case "api_session_clear":
        item = null;
        return null;
      case "shop_cache_write":
        return store.write(args.key, args.text);
      case "shop_cache_read":
        return store.read(args.key);
      case "shop_cache_clear":
        return store.clear();
      // the shell answers its own words, `unavailable` where there is no keychain and `keychain` when it refused
      case "shop_cache_seal_key":
        return store.sealKey(args.make).catch((e) => Promise.reject(e instanceof NoKeychain ? "unavailable" : "keychain"));
      case "shop_cache_seal_key_clear":
        return store.dropSealKey().then(() => null, (e) => Promise.reject(e instanceof NoKeychain ? "unavailable" : "keychain"));
    }
    throw new Error(`no such command: ${cmd}`);
  };
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
  return { calls, commands: (name: string) => calls.filter((c) => c.cmd === name), answered: () => answered };
}

/** A clock a test moves by hand. */
export function clock(start = Date.UTC(2026, 10, 23, 3, 0, 0)) {
  const c = { ms: start, now: () => c.ms, pass: (ms: number) => void (c.ms += ms) };
  return c;
}

/** What an earlier run left on disk for the shop, as the shell holds it (the file's name, and its text, sealed with the
 *  tests' key): the read of `serveShop(api, over)` as of `at`. */
export async function savedRead(at: number, over: Parameters<typeof serveShop>[1] = {}): Promise<Record<string, string>> {
  const api = serveShop(fakeApi(), over);
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(Date.now())) });
  const read = await readShop(session, () => at);
  if (!read.ok) throw new Error("the fixture's read failed");
  return { [cacheKey(ORIGIN, "apple:owner-1")]: await sealedFile(encodeSnapshot(read.snapshot)) };
}

// ---- several shops (docs/several-shops.md; docs/pilot-api.md, "Several shops") -------------------------------------

/** A shop as `GET /v1/shops` lists it. */
export interface ShopJson {
  id: string;
  name: string;
  ownerName: string;
  role: "owner" | "helper";
}

/** Two sample shops: one the signed-in person owns, one they help at. */
export const SHOP_A: ShopJson = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon", role: "owner" };
export const SHOP_B: ShopJson = { id: "pilot:shop-b", name: "Ran Pa Noi", ownerName: "Noi", role: "helper" };

/** A plainly fake shop session token. A real one is `mos1.` (an owner's) or `mhs1.` (a helper's), the shop in base64url,
 *  and 64 hex digits; `n` tells one opening from the next. */
export function shopToken(shop: string, role: "owner" | "helper", n = 1): string {
  return `${role === "owner" ? "mos1" : "mhs1"}.test-${shop.replace(/[^a-z0-9]/gi, "-")}.fake-${n}`;
}

export interface ServedShops {
  /** the shops `GET /v1/shops` lists; change it to move a shop off the list */
  list: ShopJson[];
  /** each shop's open approvals, by shop id */
  approvals: Record<string, unknown[]>;
  /** each shop's recent approvals, the ones that stopped waiting (`settledJson`), by shop id; or the answer to give instead */
  recent: Record<string, Recent>;
  /** shops whose sessions the API answers 401 `removed` or `unlinked` with this time, by shop id */
  ended: Record<string, { error: "removed" | "unlinked"; at: string }>;
  /** every token the fake gave, by token: its shop and role */
  tokens: Map<string, { shop: string; role: "owner" | "helper" }>;
  /** the tokens the fake no longer takes (ended, or refused on purpose), which answer 401 `unauthorized` */
  refused: Set<string>;
  /** how many times each shop was opened */
  opened: Record<string, number>;
  /** each shop's work, by shop id, as an owner's session reads it (`GET /v1/tasks`, `/v1/schedules`, `/v1/inbound/attention`
   *  and `/v1/routines`), and as the owner's changes to the team leave it; a shop the person owns with none listed here has
   *  no tasks, no routines and all three members on */
  work: Record<string, ShopWorkJson>;
  /** what each shop's team knows, by shop id, in `@manut/shop-memory`'s own state: the owner's own routes read and change it, as
   *  apps/api's do (`/v1/memory`); a shop with none listed here knows nothing yet. Seed it with `learned`. */
  memory: Record<string, MemoryState>;
  /** each shop's conversations with Buddy, by shop id, oldest made first, as apps/api's chat keeps them (`/v1/chat/*`) */
  chat: Record<string, FakeChatThread[]>;
  /** what every message is answered with instead of Buddy's answer, keeping nothing, as apps/api refuses one; null to answer */
  chatRefusal: FakeAnswer | null;
  /** How `POST /v1/chat/jobs` reads the owner's words (item 383c3c): the job it starts for them, why it starts none, or the answer to give
   *  instead. Null, as every test begins, is the API with this switched off, which refuses it. */
  chatJobs: ((words: string) => FakeJobReading) | null;
  /** what every removal of a conversation is answered with instead of deleting it (item 102l-6), as apps/api refuses one; null to delete */
  chatRemoval: FakeAnswer | null;
  /** The model each shop chose for Buddy (`POST /v1/chat/model`, item 238i), by shop id; a shop with none is on the cheap one. */
  chatModel: Record<string, string>;
  /** What `GET /v1/chat/model` and `POST /v1/chat/model` answer instead of the menu and the choice, as apps/api refuses one; null to answer. */
  chatModelRefusal: FakeAnswer | null;
  /** Puts a conversation the API already held into `shop`, as if earlier messages had made it: it is read like any other. */
  seedChat(shop: string, thread: FakeChatThread): void;
  /** Buddy's answer to a message, as the stand-in provider gives it: the owner's words, and what else came with them (`note`: Manut AI's
   *  note to Buddy, which the API gives the model and does not keep; `sentOnFrom`: the title the API gives the model as the mark) */
  chatAnswer: (text: string, sent: { note?: string; sentOnFrom?: string }) => { text: string; stopReason?: string };
  /** Optional refusal for `POST /v1/chat/threads/rename`; null to succeed. */
  chatRenameRefusal: FakeAnswer | null;
  /** Optional short title returned by `POST /v1/chat/threads/title` (null returns `{ generated: false }`). */
  chatTitle: ((thread: FakeChatThread) => string | null) | null;
}

/** What the owner's words are read as (apps/api chat-jobs.ts): a member's job, which starts, with why its chat does not have it when it could not
 *  be kept there; or why none could be told; or a refusal, or an answer that never arrives. */
export type FakeJobReading = { kind: string; member: string; notKept?: string } | { unclear: string; found?: number; name?: string } | FakeAnswer;

/** One conversation as apps/api's chat keeps it (chat-store.ts), its times as the API answers them. */
export interface FakeChatThread {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  titleCustom?: true;
  titleGenerated?: true;
  messages: { id: string; from: "owner" | "buddy"; text: string; at: string; stopReason?: string; sentOnFrom?: string; noted?: true;
    file?: { name: string; chars: number } | { name: string; kind: "picture" | "pdf"; bytes: number };
    /** Buddy's, with no words: the message before it was given to the team as this job (item 383c1) */
    job?: { kind: string; member: string; taskId: string } }[];
}

/** What a shop's team has learned: each text with where it came from, in the order given, as the package's `propose` keeps them
 *  (a customer's words wait for the owner). */
export function learned(...facts: { text: string; source?: FactSource; at?: number }[]): MemoryState {
  return facts.reduce((state, f, i) => {
    const made = propose(state, f.text, f.source ?? { kind: "owner" }, f.at ?? T0 + i * 1000);
    if (!made.ok) throw new Error(`the fixture's fact "${f.text}" was refused: ${made.reason}`);
    return made.state;
  }, emptyState());
}

/** A shop's work as the fake API keeps it: its tasks (`taskJson`'s shape, oldest first), schedules and attention items,
 *  the team's routines, and Buddy's first-week questions. */
export interface ShopWorkJson {
  tasks: unknown[];
  schedules: unknown[];
  attention: unknown[];
  team: { paused: boolean; since: string | null; members: string[]; names?: Record<string, string>; faceRevs?: Record<string, number>; jobs?: "safe_point"; pausedMembers?: Record<string, string> };
  routines: Record<string, unknown>[];
  questions: QuestionJson[];
}

/** One of Buddy's first-week questions as the shop's object keeps it (apps/api routine-store.ts `Question`): its id and words, and
 *  the id of the fact it became once the owner answered. The owner's session lists the ones with no fact only. */
export interface QuestionJson {
  id: string;
  text: string;
  factId?: string;
}

/** A shop's first-week questions as a template makes them: `q1` onwards, in the order given, none answered. */
export function firstWeek(...texts: string[]): QuestionJson[] {
  return texts.map((text, i) => ({ id: `q${i + 1}`, text }));
}

/** One of the team's routines as `GET /v1/routines` lists it (apps/api routine-setup.ts `routineView`): by default Ton's
 *  morning brief, every day at 08:00, switched on. */
export function routineJson(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "rt-0001-brief",
    name: "Morning brief",
    action: "brief",
    trigger: { kind: "daily", at: "08:00" },
    timeZone: "Asia/Bangkok",
    asksFirst: false,
    member: "ton",
    when: "Every day at 08:00",
    paused: false,
    next: iso(T0 + 7 * 3600_000),
    createdAt: iso(T0 - 86_400_000),
    lastRun: null,
    allowance: null,
    allowable: false,
    ...over,
  };
}

/** One of Nam's night reply routines as `GET /v1/routines` lists it: a reply routine in a window that crosses midnight, so the API
 *  would take an owner's night-replies allowance on it (`allowable`), which is off. */
export function nightReplyJson(over: Record<string, unknown> = {}): Record<string, unknown> {
  return routineJson({
    id: "rt-0002-night",
    name: "Answer customers at night",
    action: "reply",
    trigger: { kind: "window", from: "21:00", to: "08:00" },
    asksFirst: true,
    member: "nam",
    when: "Between 21:00 and 08:00",
    next: null,
    allowable: true,
    ...over,
  });
}

/** A member's job as the task's export carries it (apps/api workers.ts): the task the runner made, the log with its claim
 *  and what the run reported, the run itself and the draft it wrote. By default Nam's reply, done, at ฿0.38. */
export function workerTaskJson(over: { id?: string; member?: string; job?: string; title?: string; claimedAt?: number; finishedAt?: number | null; outcome?: string | null; status?: string; reason?: string; draft?: string | null; costSatang?: number; tokens?: number; deadline?: number } = {}) {
  const id = over.id ?? "worker-task-1";
  const attemptId = `${id}-attempt`;
  const member = over.member ?? "nam";
  const claimedAt = over.claimedAt ?? T0 + 60_000;
  const finishedAt = over.finishedAt === undefined ? claimedAt + 4_000 : over.finishedAt;
  const status = over.status ?? (finishedAt === null ? "active" : "done");
  return {
    task: { id, title: over.title ?? "A reply to a customer", objective: "Draft a reply to a customer's message for the owner to read.", state: "draft", location: "cloud", funding: "cloudBYOK", criteria: [], updatedAt: iso(claimedAt), tenantId: SHOP_A.id },
    events: [
      { seq: 1, kind: "created", at: iso(claimedAt - 1_000), rev: 1, via: "put" },
      { seq: 2, kind: "updated", at: iso(claimedAt), rev: 2, via: `attempt:claim:${attemptId}` },
      { seq: 3, kind: "agent", at: iso(claimedAt + 1_000), rev: 2, attemptId, event: { type: "turnStarted" } },
      { seq: 4, kind: "agent", at: iso(claimedAt + 3_000), rev: 2, attemptId, event: { type: "spend", tokens: over.tokens ?? 640, model: "claude-haiku-5-5", costSatang: over.costSatang ?? 38 } },
    ],
    eventFloor: 0,
    actions: [],
    attempts: [
      {
        id: attemptId,
        executorId: member,
        fence: "f",
        leaseUntil: (claimedAt + 300_000) / 1000,
        inputRevision: "r",
        maxSteps: 40,
        deadline: (over.deadline ?? claimedAt + 1_200_000) / 1000,
        status,
        ...(over.outcome === null || status === "active" ? {} : { outcome: over.outcome ?? "done" }),
        ...(over.reason ? { reason: over.reason } : {}),
        ...(finishedAt === null ? {} : { finishedAt: finishedAt / 1000 }),
        steps: [],
      },
    ],
    attemptsTruncated: false,
    requests: [],
    drafts: over.draft === null ? [] : [{ attemptId, member, job: over.job ?? "reply", text: over.draft ?? "Thank you! Your parcel left this morning.", at: iso(finishedAt ?? claimedAt) }],
  };
}

/** What a shop the person owns holds when a test says nothing: no tasks, no routines, and the whole team on. */
const emptyWork = (): ShopWorkJson => ({ tasks: [], schedules: [], attention: [], team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [], questions: [] });

/** Serves the several-shops routes over `api`, as apps/api answers them: the list, opening a shop session (owned and
 *  helped shops alike, 404 for a shop not listed), each shop's `GET /v1/approvals` and its decision and pass-on routes by
 *  the shop session it is sent with, and ending a session. A request with any other bearer on those routes is the
 *  sign-in's: `GET /v1/approvals` then answers what `serveShop` would (the signed-in tenant's own). */
export function serveShops(api: FakeApi, list: ShopJson[], approvals: Record<string, unknown[]> = {}, now: () => number = Date.now, work: Record<string, Partial<ShopWorkJson>> = {}): ServedShops {
  const served: ServedShops = {
    list,
    approvals,
    recent: {},
    ended: {},
    tokens: new Map(),
    refused: new Set(),
    opened: {},
    work: Object.fromEntries(list.filter((s) => s.role === "owner").map((s) => [s.id, { ...emptyWork(), ...work[s.id] }])),
    memory: {},
    chat: {},
    chatRefusal: null,
    chatJobs: null,
    chatRemoval: null,
    chatModel: {},
    chatModelRefusal: null,
    seedChat: () => undefined,
    chatAnswer: (text) => ({ text: `Manut's answer to: ${text}`, stopReason: "end_turn" }),
    chatRenameRefusal: null,
    chatTitle: null,
  };
  /** The shop a shop-session request is for, or the 401 to answer; null when the bearer is not a shop session. */
  const shopOf = (req: Recorded): { shop: string; role: "owner" | "helper" } | FakeAnswer | null => {
    if (!req.bearer || !/^m[oh]s1\./.test(req.bearer)) return null;
    const held = served.tokens.get(req.bearer);
    if (!held || served.refused.has(req.bearer)) return { status: 401, json: { error: "unauthorized" } };
    const ended = served.ended[held.shop];
    if (ended) return { status: 401, json: ended.error === "removed" ? { error: "removed", removedAt: ended.at } : { error: "unlinked", unlinkedAt: ended.at } };
    return held;
  };
  const isAnswer = (v: unknown): v is FakeAnswer => typeof v === "string" || (!!v && typeof v === "object" && "status" in v);
  api
    .on("GET", "/v1/shops", () => ({ status: 200, json: { shops: served.list } }))
    .on("POST", "/v1/shops/session", (req) => {
      const shop = served.list.find((s) => s.id === (req.body as { shop?: unknown })?.shop);
      if (!shop) return { status: 404, json: { error: "not_found" } };
      served.opened[shop.id] = (served.opened[shop.id] ?? 0) + 1;
      const accessToken = shopToken(shop.id, shop.role, served.opened[shop.id]);
      served.tokens.set(accessToken, { shop: shop.id, role: shop.role });
      const named = { id: shop.id, name: shop.name, ownerName: shop.ownerName };
      const session = { accessToken, expiresAt: iso(now() + 30 * 86_400_000) };
      return { status: 200, json: shop.role === "owner" ? { shop: named, role: "owner", account: { id: "owner-account-1" }, session } : { shop: named, role: "helper", helper: { id: "helper-1", name: "Mint" }, session } };
    })
    .on("POST", "/v1/shops/session/end", (req) => {
      const at = shopOf(req);
      if (at === null) return { status: 403, json: { error: "not_a_shop_session" } };
      if (isAnswer(at)) return at;
      served.refused.add(req.bearer!);
      return { status: 200, json: { ended: { shop: at.shop, role: at.role } } };
    });
  const listing = (req: Recorded): FakeAnswer => {
    const at = shopOf(req);
    if (at === null) return approvalsListing(new URL(req.url), [], []);
    if (isAnswer(at)) return at;
    return approvalsListing(new URL(req.url), served.approvals[at.shop] ?? [], served.recent[at.shop] ?? []);
  };
  api.on("GET", "/v1/approvals", listing);
  // An owner's session reads its shop's tasks, schedules, attention items and routines and changes its team, as apps/api
  // answers them; a helper's is told they are the owner's (403 `owner_only`).
  const ownerAt = (req: Recorded): { shop: string; work: ShopWorkJson } | FakeAnswer => {
    const at = shopOf(req);
    if (at === null) return { status: 401, json: { error: "unauthorized" } };
    if (isAnswer(at)) return at;
    if (at.role !== "owner") return { status: 403, json: { error: "owner_only" } };
    return { shop: at.shop, work: (served.work[at.shop] ??= emptyWork()) };
  };
  const owned = (req: Recorded, answer: (shop: string, work: ShopWorkJson) => FakeAnswer): FakeAnswer => {
    const at = ownerAt(req);
    return isAnswer(at) ? at : answer(at.shop, at.work);
  };
  // The sign-in's own tenant has nothing in these tests: a person in shops is never read as it.
  const ownTenant = (req: Recorded, empty: FakeAnswer, answer: (w: ShopWorkJson) => FakeAnswer): FakeAnswer =>
    shopOf(req) === null ? empty : owned(req, (_shop, w) => answer(w));
  const checkExpectedShop = (req: Recorded, shop: string): FakeAnswer | null => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) return { status: 400, json: { error: "invalid_request" } };
    const body = req.body as Record<string, unknown>;
    if ("tenant" in body) return { status: 400, json: { error: "invalid_request" } };
    if ("expectedShop" in body) {
      if (typeof body.expectedShop !== "string" || !body.expectedShop) return { status: 400, json: { error: "invalid_request" } };
      if (body.expectedShop !== shop) return { status: 409, json: { error: "shop_mismatch" } };
      const { expectedShop: _ok, ...rest } = body;
      return Object.keys(rest).length === 0 ? null : { status: 400, json: { error: "invalid_request" } };
    }
    return Object.keys(body).length === 0 ? null : { status: 400, json: { error: "invalid_request" } };
  };
  api
    .on("GET", "/v1/tasks", (req) => ownTenant(req, { status: 200, json: { tasks: [], next: null } }, (w) => taskPage(w.tasks, req)))
    .on("GET", "/v1/schedules", (req) => ownTenant(req, { status: 200, json: { schedules: [] } }, (w) => ({ status: 200, json: { schedules: w.schedules } })))
    .on("GET", "/v1/inbound/attention", (req) => ownTenant(req, { status: 200, json: { items: [] } }, (w) => ({ status: 200, json: { items: w.attention } })))
    // An owner's session is also told the questions Buddy has still to ask (apps/api's `unansweredQuestions`): the ones with no fact, by id and words.
    .on("GET", "/v1/routines", (req) => owned(req, (shop, w) => ({ status: 200, json: { tenant: shop, team: w.team, routines: w.routines, questions: w.questions.filter((q) => q.factId === undefined).map(({ id, text }) => ({ id, text })) } })))
    .on("POST", "/v1/team/pause", (req) => owned(req, (shop, w) => {
      const checked = checkExpectedShop(req, shop);
      if (checked) return checked;
      w.team = { ...w.team, paused: true, since: w.team.since ?? iso(now()) };
      return { status: 200, json: { team: w.team } };
    }))
    .on("POST", "/v1/team/resume", (req) => owned(req, (shop, w) => {
      const checked = checkExpectedShop(req, shop);
      if (checked) return checked;
      w.team = { ...w.team, paused: false, since: null };
      return { status: 200, json: { team: w.team } };
    }));
  for (const [path, paused] of [["/v1/routines/pause", true], ["/v1/routines/resume", false]] as const) {
    api.on("POST", path, (req) =>
      owned(req, (_shop, w) => {
        const routine = w.routines.find((r) => r.id === (req.body as { routineId?: unknown })?.routineId);
        if (!routine) return { status: 404, json: { error: "not_found" } };
        if (!paused && typeof routine.member === "string" && !w.team.members.includes(routine.member)) {
          return { status: 409, json: { error: "member_off" } };
        }
        if (routine.paused !== paused) {
          routine.paused = paused;
          delete routine.pausedReason;
        }
        if (paused) routine.next = null;
        else if (routine.next === null && routine.trigger && (routine.trigger as { kind?: string }).kind !== "stockBelow") {
          const built = createRoutine({
            id: String(routine.id),
            name: String(routine.name),
            action: routine.action as ActionKind,
            trigger: routine.trigger as Trigger,
            timeZone: String(routine.timeZone),
            asksFirst: Boolean(routine.asksFirst),
          });
          if (built.ok) {
            const next = nextRun(built.routine, now());
            routine.next = next === null ? null : iso(next);
          }
        }
        return { status: 200, json: { routine } };
      }),
    );
  }
  ownerMemoryRoutes(api, served, owned, now);
  ownerQuestionRoutes(api, served, owned, now);
  ownerRoutineRoutes(api, owned, now);
  ownerChatRoutes(api, served, owned, now);
  teamMemberRoutes(api, owned, now);
  return served;
}

type Owned = (req: Recorded, answer: (shop: string, work: ShopWorkJson) => FakeAnswer) => FakeAnswer;

/** What apps/api's routines.ts answers an owner choosing the team (item 237e): `POST /v1/team/add` with exactly `{ member }`, and
 *  removal through the shared removal approval (`/v1/team/removal`, `/removal/decision`, `/v1/team/remove`), each settling once. */
function teamMemberRoutes(api: FakeApi, owned: Owned, now: () => number): void {
  const ROSTER = ["nam", "pim", "ton"];
  const ADD_ID = /^[a-zA-Z0-9._-]{1,64}$/;
  const stripExpected = (raw: unknown, shop: string): { ok: false; answer: FakeAnswer } | { ok: true; body: Record<string, unknown> } => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, answer: { status: 400, json: { error: "invalid_request" } } };
    const body = raw as Record<string, unknown>;
    if ("tenant" in body) return { ok: false, answer: { status: 400, json: { error: "invalid_request" } } };
    if ("expectedShop" in body) {
      if (typeof body.expectedShop !== "string" || !body.expectedShop) return { ok: false, answer: { status: 400, json: { error: "invalid_request" } } };
      if (body.expectedShop !== shop) return { ok: false, answer: { status: 409, json: { error: "shop_mismatch" } } };
      const { expectedShop: _ok, ...rest } = body;
      return { ok: true, body: rest };
    }
    return { ok: true, body };
  };
  const exact = (body: Record<string, unknown>, keys: readonly string[]): boolean =>
    Object.keys(body).length === keys.length && keys.every((k) => k in body);
  const removals = new Map<string, { shop: string; record: ApprovalRecord; consumed: boolean }>();
  const addIdsByShop = new Map<string, Map<string, string>>();
  const pastAddIdsByShop = new Map<string, Map<string, Set<string>>>();
  let seq = 0;
  api.on("POST", "/v1/team/add", (req) => owned(req, (shop, w) => {
    const parsed = stripExpected(req.body, shop);
    if (!parsed.ok) return parsed.answer;
    const { body } = parsed;
    const keys = Object.keys(body);
    if (!keys.includes("member") || !keys.every((k) => k === "member" || k === "addId") || !ROSTER.includes(body.member as string)) {
      return { status: 400, json: { error: "invalid_request" } };
    }
    const addId = "addId" in body ? body.addId : undefined;
    if (addId !== undefined && (typeof addId !== "string" || !ADD_ID.test(addId))) return { status: 400, json: { error: "invalid_request" } };
    const member = body.member as string;
    const shopIds = addIdsByShop.get(shop) ?? new Map<string, string>();
    addIdsByShop.set(shop, shopIds);
    const pastIds = pastAddIdsByShop.get(shop) ?? new Map<string, Set<string>>();
    pastAddIdsByShop.set(shop, pastIds);
    if (w.team.members.includes(member)) {
      if (addId !== undefined && shopIds.get(member) === addId) return { status: 200, json: { team: w.team, alreadyAddedByThisRequest: true } };
      return { status: 409, json: { error: "already_on" } };
    }
    if (addId !== undefined && pastIds.get(member)?.has(addId)) return { status: 409, json: { error: "already_decided" } };
    const limit = (w.team as { memberLimit?: number }).memberLimit;
    if (typeof limit === "number" && w.team.members.length >= limit) return { status: 409, json: { error: "member_limit", limit } };
    if (addId !== undefined) {
      shopIds.set(member, addId);
      const seen = pastIds.get(member) ?? new Set<string>();
      seen.add(addId);
      pastIds.set(member, seen);
    }
    w.team = { ...w.team, members: ROSTER.filter((m) => m === member || w.team.members.includes(m)) };
    return { status: 200, json: { team: w.team } };
  }));
  // Pausing one member, or resuming it (apps/api's `/routines/team/member`): only a member on, the field left out once nobody is
  // paused alone, and a second press changing nothing.
  for (const [path, paused] of [["/v1/team/member/pause", true], ["/v1/team/member/resume", false]] as const) {
    api.on("POST", path, (req) => owned(req, (shop, w) => {
      const parsed = stripExpected(req.body, shop);
      if (!parsed.ok) return parsed.answer;
      const { body } = parsed;
      if (!exact(body, ["member"]) || !ROSTER.includes(body.member as string)) return { status: 400, json: { error: "invalid_request" } };
      const member = body.member as string;
      if (!w.team.members.includes(member)) return { status: 404, json: { error: "not_on_team" } };
      const { pausedMembers, ...rest } = w.team;
      const next = { ...pausedMembers };
      if (paused) next[member] ??= iso(now());
      else delete next[member];
      w.team = Object.keys(next).length > 0 ? { ...rest, pausedMembers: next } : rest;
      return { status: 200, json: { team: w.team } };
    }));
  }
  api.on("POST", "/v1/team/removal", (req) => owned(req, (shop, w) => {
    const parsed = stripExpected(req.body, shop);
    if (!parsed.ok) return parsed.answer;
    const { body } = parsed;
    if (!exact(body, ["member"])) return { status: 400, json: { error: "invalid_request" } };
    const member = body.member as string;
    if (!w.team.members.includes(member)) return { status: 404, json: { error: "not_on_team" } };
    const id = `member-removal-${++seq}`;
    const opened = openTransition(undefined, { id, kind: "command", expiresAt: now() + 600_000,
      detail: { action: "team.member.remove", tenant: shop, shopName: shop, memberId: member, name: member },
      options: [{ id: "remove", label: "Remove from team", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
    }, now());
    if (!opened.result.ok || !opened.next) throw new Error("not_opened");
    removals.set(id, { shop, record: opened.next, consumed: false });
    return { status: 200, json: { request: opened.result.request } };
  }));
  api.on("POST", "/v1/team/removal/decision", (req) => owned(req, (shop) => {
    const parsed = stripExpected(req.body, shop);
    if (!parsed.ok) return parsed.answer;
    if (!exact(parsed.body, ["approval", "seenRevision", "approve"])) return { status: 400, json: { error: "invalid_request" } };
    const body = parsed.body as { approval: string; seenRevision: number; approve: boolean };
    const held = removals.get(body.approval);
    if (!held || held.shop !== shop) return { status: 404, json: { error: "approval_not_found" } };
    const decided = decideTransition(held.record, { requestId: body.approval, seenRevision: body.seenRevision,
      optionId: body.approve ? "remove" : "keep", decidedBy: "test-owner", role: "owner" }, { now: now(), running: {} });
    // As apps/api's removal approval says it: a decision that came after the ten minutes is 410 approval_expired, not 409.
    if (!decided.result.ok) return decided.result.refused === "expired" ? { status: 410, json: { error: "approval_expired" } } : { status: 409, json: { error: decided.result.refused } };
    if (decided.next) held.record = decided.next;
    return { status: 200, json: { decision: decided.result.decision } };
  }));
  api.on("POST", "/v1/team/remove", (req) => owned(req, (shop, w) => {
    const parsed = stripExpected(req.body, shop);
    if (!parsed.ok) return parsed.answer;
    if (!exact(parsed.body, ["member", "approval"])) return { status: 400, json: { error: "invalid_request" } };
    const body = parsed.body as { member: string; approval: string };
    const held = removals.get(body.approval);
    if (!held || held.shop !== shop) return { status: 404, json: { error: "approval_not_found" } };
    if ((held.record.request.detail as { memberId: string }).memberId !== body.member) return { status: 409, json: { error: "approval_mismatch" } };
    if (held.consumed) return { status: 409, json: { error: "approval_consumed" } };
    // The approval is good for ten minutes however it was decided; a removal after that is 410 and changes nothing.
    if (now() >= held.record.request.expiresAt!) return { status: 410, json: { error: "approval_expired" } };
    if (held.record.status !== "decided" || held.record.decision.optionId !== "remove") return { status: 409, json: { error: "approval_required" } };
    if ((held.record.request.expiresAt ?? Infinity) <= now()) return { status: 409, json: { error: "approval_expired" } };
    held.consumed = true;
    addIdsByShop.get(shop)?.delete(body.member);
    w.team = { ...w.team, members: w.team.members.filter((m) => m !== body.member) };
    return { status: 200, json: { team: w.team } };
  }));
}

/** What apps/api's `memory.ts` answers a session: its own shop's facts (`GET /v1/memory`) and the owner's four changes, each a body of
 *  exactly the fields it reads, through the package. A helper's session is 403 `owner_only`. A fact whose words look private, kept
 *  from before item 364, carries `notUsed` with the reason on the way out (item 378), as the API adds it, and the record is left as
 *  it was. */
function ownerMemoryRoutes(api: FakeApi, served: ServedShops, owned: Owned, now: () => number): void {
  const shown = (f: Fact) => {
    const reason = notUsedReason(f);
    return reason ? { ...f, notUsed: reason } : f;
  };
  const STATUS: Record<string, number> = {
    invalid_text: 400, looks_like_password: 400, looks_like_card_number: 400, looks_like_id_number: 400, invalid_source: 400,
    not_found: 404, already_known: 409, forgotten: 409, full: 409, wrong_state: 409,
  };
  const exact = (body: unknown, keys: readonly string[]): body is Record<string, unknown> =>
    !!body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length === keys.length && keys.every((k) => k in (body));
  const stateOf = (shop: string): MemoryState => (served.memory[shop] ??= emptyState());
  api.on("GET", "/v1/memory", (req) =>
    owned(req, (shop) => {
      const state = stateOf(shop);
      return { status: 200, json: { tenant: shop, facts: state.facts.map(shown), forgottenCount: state.forgotten.length } };
    }),
  );
  type Done = { ok: true; state: MemoryState; reply: unknown } | { ok: false; reason: string };
  const fact = (r: Result): Done => (r.ok ? { ok: true, state: r.state, reply: shown(r.fact) } : { ok: false, reason: r.reason });
  const change = (path: string, keys: readonly string[], run: (state: MemoryState, body: Record<string, unknown>) => Done) =>
    api.on("POST", path, (req) =>
      owned(req, (shop) => {
        if (!exact(req.body, keys)) return { status: 400, json: { error: "invalid_request" } };
        const body = req.body;
        if ("id" in body && !(typeof body.id === "string" && body.id.length > 0 && body.id.length <= 64)) return { status: 400, json: { error: "invalid_request" } };
        const done = run(stateOf(shop), body);
        if (!done.ok) return { status: STATUS[done.reason] ?? 400, json: { error: done.reason } };
        served.memory[shop] = done.state;
        return { status: 200, json: done.reply };
      }),
    );
  change("/v1/memory/remember", ["text"], (state, body) => fact(rememberFact(state, body.text as string, now())));
  change("/v1/memory/confirm", ["id"], (state, body) => fact(confirmFact(state, body.id as string, now())));
  // "Which is right?" (item 237w): answers both sides, as the API does.
  change("/v1/memory/pick", ["id"], (state, body) => {
    const r = pickFact(state, body.id as string, now());
    return r.ok ? { ok: true, state: r.state, reply: { fact: shown(r.fact), overruled: shown(r.overruled) } } : { ok: false, reason: r.reason };
  });
  change("/v1/memory/correct", ["id", "text"], (state, body) => fact(correctFact(state, body.id as string, body.text as string, now())));
  const removals = new Map<string, { shop: string; record: ApprovalRecord; consumed: boolean }>();
  let seq = 0;
  api.on("POST", "/v1/memory/removal", req => owned(req, shop => {
    if (!exact(req.body, ["id", "text"])) return { status: 400, json: { error: "invalid_request" } };
    const body = req.body as { id: string; text: string };
    const fact = stateOf(shop).facts.find(f => f.id === body.id);
    if (!fact) return { status: 404, json: { error: "not_found" } };
    if (fact.text !== body.text) return { status: 409, json: { error: "fact_changed" } };
    const id = `memory-removal-${++seq}`;
    const opened = openTransition(undefined, { id, kind: "command", expiresAt: now() + 600_000,
      detail: { action: "memory.forget", tenant: shop, shopName: shop, factId: fact.id, text: fact.text },
      options: [{ id: "remove", label: "Forget", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
    }, now());
    if (!opened.result.ok || !opened.next) throw new Error("not_opened");
    removals.set(id, { shop, record: opened.next, consumed: false });
    return { status: 200, json: { request: opened.result.request } };
  }));
  api.on("POST", "/v1/memory/removal/decision", req => owned(req, shop => {
    if (!exact(req.body, ["approval", "seenRevision", "approve"])) return { status: 400, json: { error: "invalid_request" } };
    const body = req.body as { approval: string; seenRevision: number; approve: boolean };
    const held = removals.get(body.approval);
    if (!held || held.shop !== shop) return { status: 404, json: { error: "approval_not_found" } };
    const decided = decideTransition(held.record, { requestId: body.approval, seenRevision: body.seenRevision,
      optionId: body.approve ? "remove" : "keep", decidedBy: "test-owner", role: "owner" }, { now: now(), running: {} });
    if (!decided.result.ok) return { status: decided.result.refused === "expired" ? 410 : 409,
      json: { error: decided.result.refused === "expired" ? "approval_expired" : decided.result.refused } };
    if (decided.next) held.record = decided.next;
    return { status: 200, json: { decision: decided.result.decision } };
  }));
  api.on("POST", "/v1/memory/forget", req => owned(req, shop => {
    if (!exact(req.body, ["id", "approval"])) return { status: 400, json: { error: "invalid_request" } };
    const body = req.body as { id: string; approval: string };
    const held = removals.get(body.approval);
    if (!held || held.shop !== shop) return { status: 404, json: { error: "approval_not_found" } };
    const detail = held.record.request.detail as { factId: string; text: string };
    if (detail.factId !== body.id) return { status: 409, json: { error: "approval_mismatch" } };
    if (held.consumed) return { status: 409, json: { error: "approval_consumed" } };
    if (held.record.request.expiresAt! <= now()) return { status: 410, json: { error: "approval_expired" } };
    if (held.record.status !== "decided" || held.record.decision.optionId !== "remove") return { status: 409, json: { error: "approval_required" } };
    const current = stateOf(shop).facts.find(f => f.id === body.id);
    if (current && current.text !== detail.text) return { status: 409, json: { error: "fact_changed" } };
    const gone = forgetFact(stateOf(shop), body.id);
    if (!gone.ok) return { status: STATUS[gone.reason] ?? 400, json: { error: gone.reason } };
    held.consumed = true;
    for (const value of removals.values()) {
      const detail = value.record.request.detail as { factId: string; text?: string };
      if (value.shop === shop && detail.factId === body.id) {
        const { text: _text, ...rest } = detail;
        value.record = { ...value.record, request: { ...value.record.request, detail: rest } };
      }
    }
    served.memory[shop] = gone.state;
    return { status: 200, json: { id: body.id } };
  }));
}

/** What apps/api's `routines.ts` answers an owner session that answers one of Buddy's first-week questions (`POST /v1/questions/answer`,
 *  item 238a): a body of exactly `{ questionId, text }`, the answer becoming the owner's own fact through the package's `remember` (so
 *  the Memory page's next read has it) and the question keeping the fact's id; a question is answered once (409 `already_answered`),
 *  one the shop has none of is 404 `not_found`, and memory's own refusals are its own (400 `invalid_text` and the `looks_like_*` of
 *  words memory never keeps, 409 `already_known` and `full`). A refused answer keeps nothing and leaves the question open. A helper's
 *  session is 403 `owner_only`. */
function ownerQuestionRoutes(api: FakeApi, served: ServedShops, owned: Owned, now: () => number): void {
  const REFUSED: Record<string, number> = {
    invalid_text: 400, looks_like_password: 400, looks_like_card_number: 400, looks_like_id_number: 400, already_known: 409, full: 409,
  };
  api.on("POST", "/v1/questions/answer", (req) =>
    owned(req, (shop, w) => {
      const body = req.body as Record<string, unknown> | null | undefined;
      const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
      if (!body || keys.length !== 2 || !("questionId" in body) || !("text" in body) || typeof body.questionId !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(body.questionId)) {
        return { status: 400, json: { error: "invalid_request" } };
      }
      const question = w.questions.find((q) => q.id === body.questionId);
      if (!question) return { status: 404, json: { error: "not_found" } };
      if (question.factId !== undefined) return { status: 409, json: { error: "already_answered" } };
      const made = rememberFact((served.memory[shop] ??= emptyState()), body.text as string, now());
      if (!made.ok) return { status: REFUSED[made.reason] ?? 400, json: { error: made.reason } };
      served.memory[shop] = made.state;
      question.factId = made.fact.id;
      const answer = { factId: made.fact.id, text: made.fact.text, answeredAt: iso(now()) };
      return { status: 200, json: { question: { id: question.id, text: question.text, answer }, fact: made.fact } };
    }),
  );
}

/** A conversation's id as apps/api makes them (`cht-…`, chat-store.ts `THREAD_ID`), numbered so a test can tell one from the next. */
export const chatId = (n: number) => `cht-${String(n).padStart(9, "0")}-abc-${n.toString(16).padStart(8, "0")}`;

/** What apps/api's chat answers an owner session (docs/pilot-api.md, "Chat"): a message (`POST /v1/chat/messages`: `{ text }` or
 *  `{ thread, text }`, each with `note` and `sentOnFrom` if it has them and no other key, a note only as a whole note and a title only as the API
 *  keeps one, item 102l-5) makes a conversation titled by its first words when it names none, and is kept with Buddy's answer: the words alone as
 *  its text, with `sentOnFrom` and `noted: true` beside them, and nothing of the note; or, with `served.chatRefusal`, is answered that instead
 *  and nothing is kept. The shop's conversations (`GET /v1/chat/threads`, newest written
 *  first) and one conversation (`GET /v1/chat/threads/{id}`, a page of its messages oldest first: the newest 50, or with `?before=` a message
 *  id and `?limit=` the page before that message, and `next`, the id of the oldest message in the page when there are older ones, else null,
 *  as chat-store.ts `readThread` answers). Removal opens and settles an approval before `{ id, approval }` consumes it, deleting it and
 *  every message in it, or with `served.chatRemoval` is answered that instead and keeps it. A conversation of another shop is
 *  404 `thread_not_found`; a helper's session is 403 `owner_only`.
 *
 *  A request for the team (`POST /v1/chat/jobs`: exactly `{ requestId, expectedShop, words }`, with `thread` for a conversation there is) is
 *  read by `served.chatJobs`. A job starts a task on the shop's list and is kept in its conversation as the owner's words and a message of
 *  Buddy's with no words and `job`. Each press is remembered by its `requestId`: sent again it is told the same end with `already: true`,
 *  and nothing starts a second time. A message may name the press its words were read for (`press`). */
function ownerChatRoutes(api: FakeApi, served: ServedShops, owned: Owned, now: () => number): void {
  let made = 0;
  // The API's own checks of the two fields (apps/api chat.ts `isWholeNote` and `sentOnFromOf`), written out again here so a desktop that posts
  // what the API would refuse fails against this stand-in as it would against the API.
  const wholeNote = (v: unknown): v is string => {
    if (typeof v !== "string" || [...v].length > 2_000) return false;
    const lines = v.split(/[\n\r\v\f\u0085\u2028\u2029]/);
    const end = "[End of the Manut AI note]";
    // Both heads, as the API takes them: the one it had before item 320 (chat.ts `NOTE_HEAD_BEFORE_MANUT`) is kept for a desktop that
    // has not updated, and a stand-in that refused it would fail a request the API accepts.
    return (lines[0].startsWith("[Manut AI: a note to Manut]") || lines[0].startsWith("[Manut AI: a note to Buddy]")) && lines[lines.length - 1] === end &&
      lines.slice(1, -1).every((l) => !l.trimStart().startsWith("[Manut AI:") && l.trim() !== end);
  };
  const keptTitle = (v: unknown): v is string => {
    if (typeof v !== "string") return false;
    const title = v.trim();
    const n = [...title].length;
    return n >= 1 && n <= 120 && !/[\p{Cc}\p{Zl}\p{Zp}"]/u.test(title);
  };
  /** A press's id as the API takes it (apps/api model-meter.ts `isRequestKey`). */
  const isPress = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(v);
  const view = (c: FakeChatThread) => ({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messageCount: c.messages.length });
  // The API's paging (chat-store.ts `readThread`): a query of `before` (a message id) and `limit` (1 to 200, 50 by default) and nothing
  // else, each once; the newest `limit` messages, or the `limit` before the message `before` names, oldest first; `next` is the id of the
  // oldest message in the page when older ones remain, else null.
  const pageOf = (c: FakeChatThread, url: string) => {
    const query = new URL(url).searchParams;
    const names = [...query.keys()];
    const before = query.get("before");
    const limitText = query.get("limit");
    const limit = limitText === null ? 50 : /^\d{1,3}$/.test(limitText) ? Number(limitText) : 0;
    if (names.some((k) => k !== "before" && k !== "limit") || new Set(names).size !== names.length || limit < 1 || limit > 200 || (before !== null && !/^m[1-9][0-9]*$/.test(before))) return null;
    const earlier = c.messages.filter((m) => before === null || Number(m.id.slice(1)) < Number(before.slice(1)));
    const shown = earlier.slice(-limit);
    return { messages: shown, next: earlier.length > limit ? shown[0].id : null };
  };
  const threadRoute = (id: string) =>
    api.on("GET", `/v1/chat/threads/${id}`, (req) =>
      owned(req, (shop) => {
        const c = (served.chat[shop] ?? []).find((x) => x.id === id);
        const page = c && pageOf(c, req.url);
        if (c && !page) return { status: 400, json: { error: "invalid_request" } };
        if (!c || !page) return { status: 404, json: { error: "thread_not_found" } };
        return { status: 200, json: { thread: view(c), ...page } };
      }),
    );
  served.seedChat = (shop, c) => {
    (served.chat[shop] ??= []).push(c);
    threadRoute(c.id);
  };
  // The model menu (apps/api chat.ts `chatModel`, item 238i): the three models the gateway prices, each in whole satang per million
  // tokens at a rate of 3,500 satang to the dollar, the API default (so Haiku is 350 in and 1,750 out), and a choice that must be one of them, with exactly `{ model }`.
  const MENU = [
    { id: "claude-haiku-5-5", inputMicrosUsd: 100_000, outputMicrosUsd: 500_000, inputSatangPerMillion: 350, outputSatangPerMillion: 1750 },
    { id: "claude-sonnet-5-5", inputMicrosUsd: 2_000_000, outputMicrosUsd: 10_000_000, inputSatangPerMillion: 7000, outputSatangPerMillion: 35000 },
    { id: "claude-opus-5-5", inputMicrosUsd: 4_000_000, outputMicrosUsd: 20_000_000, inputSatangPerMillion: 14000, outputSatangPerMillion: 70000 },
  ];
  api.on("GET", "/v1/chat/model", (req) =>
    owned(req, (shop) => served.chatModelRefusal ?? { status: 200, json: { model: served.chatModel[shop] ?? MENU[0].id, models: MENU } }),
  );
  api.on("POST", "/v1/chat/model", (req) =>
    owned(req, (shop) => {
      const body = req.body as { model?: unknown } | null;
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 || !("model" in body)) return { status: 400, json: { error: "invalid_request" } };
      if (served.chatModelRefusal) return served.chatModelRefusal;
      if (typeof body.model !== "string" || !MENU.some((m) => m.id === body.model)) return { status: 400, json: { error: "unknown_model" } };
      served.chatModel[shop] = body.model;
      return { status: 200, json: { model: body.model } };
    }),
  );
  api.on("POST", "/v1/chat/messages", (req) =>
    owned(req, (shop) => {
      const KEYS = ["thread", "text", "note", "sentOnFrom", "file", "characterId", "press"];
      if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) || !("text" in req.body) || !Object.keys(req.body).every((k) => KEYS.includes(k))) {
        return { status: 400, json: { error: "invalid_request" } };
      }
      const body = req.body as { thread?: unknown; text: unknown; note?: unknown; sentOnFrom?: unknown; file?: unknown; characterId?: unknown; press?: unknown };
      if (body.characterId !== undefined && !isCharacterId(body.characterId)) return { status: 400, json: { error: "invalid_request" } };
      // only words the owner wrote for this chat are read as a request, so a press never comes with others' words or with a file
      if (body.press !== undefined && (!isPress(body.press) || body.sentOnFrom !== undefined || body.file !== undefined)) return { status: 400, json: { error: "invalid_request" } };
      if (body.note !== undefined && !wholeNote(body.note)) return { status: 400, json: { error: "invalid_request" } };
      if (body.sentOnFrom !== undefined && !keptTitle(body.sentOnFrom)) return { status: 400, json: { error: "invalid_request" } };
      if (typeof body.text !== "string" || !body.text.trim()) return { status: 400, json: { error: "invalid_text" } };
      if ([...body.text.trim()].length > 8_000) return { status: 400, json: { error: "text_too_long", maxChars: 8_000 } };
      // a text file (item 238d): exactly { name, text }, its words at most 20,000 characters, ten a conversation; or a picture or a PDF
      // (item 238j3): exactly { name, mediaType, data } with one of the four types and standard base64, which is kept as its name and size
      // and never its bytes (the API measures the pixels and the pages, which this stand-in does not)
      const file = body.file as { name?: unknown; text?: unknown; mediaType?: unknown; data?: unknown } | undefined;
      const media = !!file && typeof file === "object" && ("mediaType" in file || "data" in file);
      if (file !== undefined && (!file || typeof file !== "object" || typeof file.name !== "string" || !keptTitle(file.name))) return { status: 400, json: { error: "invalid_file" } };
      if (file && media) {
        if (Object.keys(file).sort().join() !== "data,mediaType,name" || typeof file.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data)) return { status: 400, json: { error: "invalid_file" } };
        if (!["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(file.mediaType as string)) return { status: 400, json: { error: "unsupported_file" } };
        if (Math.floor((file.data.length * 3) / 4) > 3 * 1024 * 1024) return { status: 400, json: { error: "file_too_big", maxBytes: 3 * 1024 * 1024 } };
      } else if (file !== undefined && (Object.keys(file).length !== 2 || typeof file.text !== "string" || !file.text.trim())) return { status: 400, json: { error: "invalid_file" } };
      if (file && !media && [...(file.text as string)].length > 20_000) return { status: 400, json: { error: "file_too_long", maxChars: 20_000 } };
      if (served.chatRefusal) return served.chatRefusal;
      const threads = (served.chat[shop] ??= []);
      const at = iso(now());
      let c = body.thread === undefined || body.thread === null ? undefined : threads.find((x) => x.id === body.thread);
      if (body.thread !== undefined && body.thread !== null && !c) return { status: 404, json: { error: "thread_not_found" } };
      if (file && c && c.messages.filter((m) => m.file).length >= 10) return { status: 409, json: { error: "files_full", maxFiles: 10 } };
      const text = body.text.trim();
      if (!c) {
        made += 1;
        c = { id: chatId(made), title: text.split(/\s+/).join(" ").slice(0, 60), createdAt: at, updatedAt: at, messages: [] };
        threads.push(c);
        threadRoute(c.id);
      }
      // what is kept is the words, with the title (trimmed) and that a note went with them; the note itself is given to the answer and kept nowhere
      const sent = { ...(body.note !== undefined ? { note: body.note } : {}), ...(body.sentOnFrom !== undefined ? { sentOnFrom: body.sentOnFrom.trim() } : {}) };
      const answered = served.chatAnswer(text, sent);
      const mediaKind: "pdf" | "picture" = file?.mediaType === "application/pdf" ? "pdf" : "picture";
      const message = { id: `m${c.messages.length + 1}`, from: "owner" as const, text, at, ...(sent.sentOnFrom !== undefined ? { sentOnFrom: sent.sentOnFrom } : {}), ...(sent.note !== undefined ? { noted: true as const } : {}),
        ...(file ? { file: media ? { name: file.name as string, kind: mediaKind, bytes: Math.floor((String(file.data).length * 3) / 4) } : { name: file.name as string, chars: [...(file.text as string)].length } } : {}) };
      const answer = { id: `m${c.messages.length + 2}`, from: "buddy" as const, text: answered.text, at, ...(answered.stopReason ? { stopReason: answered.stopReason } : {}) };
      c.messages.push(message, answer);
      c.updatedAt = at;
      return { status: 200, json: { thread: view(c), message, answer, costSatang: 3 } };
    }),
  );
  // Each press by its shop and id, as the API's object and the job's own task remember it: what it is told from now on.
  const presses = new Map<string, () => FakeAnswer>();
  let started = 0;
  api.on("POST", "/v1/chat/jobs", (req) =>
    owned(req, (shop) => {
      const { thread = null, ...body } = (req.body ?? {}) as Record<string, unknown>;
      if (Object.keys(body).sort().join() !== "expectedShop,requestId,words" || !isPress(body.requestId) || (thread !== null && typeof thread !== "string")) return { status: 400, json: { error: "invalid_request" } };
      if (body.expectedShop !== shop) return { status: 409, json: { error: "shop_mismatch" } };
      const words = typeof body.words === "string" ? body.words.trim() : "";
      if (!words) return { status: 400, json: { error: "invalid_text" } };
      if ([...words].length > 500) return { status: 400, json: { error: "text_too_long", maxChars: 500 } };
      if (!served.chatJobs) return { status: 403, json: { error: "feature_disabled", feature: "chatJobs" } };
      const press = `${shop}\n${body.requestId}`;
      const before = presses.get(press);
      if (before) return before();
      const threads = (served.chat[shop] ??= []);
      let c = thread === null ? undefined : threads.find((x) => x.id === thread);
      if (thread !== null && !c) return { status: 404, json: { error: "thread_not_found" } };
      const read = served.chatJobs(words);
      if (typeof read === "string" || "status" in read) return read;
      if ("unclear" in read) {
        presses.set(press, () => ({ status: 200, json: { ...read, already: true } }));
        return { status: 200, json: { ...read, costSatang: 2 } };
      }
      started += 1;
      const { notKept, ...job } = read;
      const taskId = `worker-task-00000000-0000-4000-8000-${String(started).padStart(12, "0")}`;
      const at = iso(now());
      (served.work[shop] ??= emptyWork()).tasks.push(workerTaskJson({ id: taskId, member: job.member, job: job.kind, title: words, claimedAt: now(), finishedAt: null, draft: null }));
      if (notKept !== undefined) {
        presses.set(press, () => ({ status: 200, json: { job, taskId, notKept, already: true } }));
        return { status: 200, json: { job, taskId, notKept, costSatang: 2 } };
      }
      if (!c) {
        made += 1;
        c = { id: chatId(made), title: words.split(/\s+/).join(" ").slice(0, 60), createdAt: at, updatedAt: at, messages: [] };
        threads.push(c);
        threadRoute(c.id);
      }
      const kept = c;
      const message = { id: `m${kept.messages.length + 1}`, from: "owner" as const, text: words, at };
      const answer = { id: `m${kept.messages.length + 2}`, from: "buddy" as const, text: "", at, job: { ...job, taskId } };
      kept.messages.push(message, answer);
      kept.updatedAt = at;
      presses.set(press, () =>
        threads.includes(kept)
          ? { status: 200, json: { job, taskId, thread: view(kept), message, answer, already: true } }
          : { status: 200, json: { job, taskId, notKept: "thread_not_found", already: true } });
      return { status: 200, json: { job, taskId, thread: view(kept), message, answer, costSatang: 2 } };
    }),
  );
  api.on("GET", "/v1/chat/threads", (req) =>
    owned(req, (shop) => ({ status: 200, json: { threads: [...(served.chat[shop] ?? [])].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).map(view) } })),
  );
  const approvals = new Map<string, { shop: string; thread: string; record: ApprovalRecord; consumed?: boolean }>();
  api.on("POST", "/v1/chat/threads/removal", req => owned(req, shop => {
    const body = req.body as { id: string; title: string };
    if (!body || Object.keys(body).sort().join() !== "id,title") return { status: 400, json: { error: "invalid_request" } };
    const c = served.chat[shop]?.find(c => c.id === body.id);
    if (!c) return { status: 404, json: { error: "thread_not_found" } };
    if (body.title !== c.title) return { status: 409, json: { error: "thread_changed" } };
    const id = `removal-${approvals.size + 1}`;
    const opened = openTransition(undefined, { id, kind: "command", detail: { action: "chat.thread.remove", tenant: shop, threadId: c.id, title: c.title },
      options: [{ id: "remove", label: "Remove conversation", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }], expiresAt: now() + 600_000 }, now());
    if (!opened.next || !opened.result.ok) throw new Error("fixture_removal_not_opened");
    approvals.set(id, { shop, thread: c.id, record: opened.next });
    return { status: 200, json: { request: opened.result.request } };
  }));
  api.on("POST", "/v1/chat/threads/removal/decision", req => owned(req, shop => {
    const body = req.body as { approval: string; seenRevision: number; approve: boolean };
    const stored = approvals.get(body?.approval);
    if (!stored || stored.shop !== shop) return { status: 404, json: { error: "approval_not_found" } };
    const decided = decideTransition(stored.record, { requestId: body.approval, seenRevision: body.seenRevision, optionId: body.approve ? "remove" : "keep", role: "owner", decidedBy: "fixture-owner" }, { running: {}, now: now() });
    if (!decided.result.ok) return { status: 409, json: { error: decided.result.refused } };
    if (decided.next) stored.record = decided.next;
    return { status: 200, json: { decision: decided.result.decision } };
  }));
  api.on("POST", "/v1/chat/threads/remove", req => owned(req, shop => {
    const body = req.body as { id: string; approval: string };
    if (!body || Object.keys(body).sort().join() !== "approval,id") return { status: 400, json: { error: "invalid_request" } };
    if (served.chatRemoval) return served.chatRemoval;
    const stored = approvals.get(body.approval);
    if (!stored || stored.shop !== shop) return { status: 404, json: { error: "approval_not_found" } };
    if (stored.thread !== body.id) return { status: 409, json: { error: "approval_mismatch" } };
    if (stored.consumed) return { status: 409, json: { error: "approval_consumed" } };
    if (stored.record.status !== "decided" || stored.record.decision.optionId !== "remove") return { status: 409, json: { error: "approval_required" } };
    const threads = served.chat[shop] ?? [];
    const at = threads.findIndex(c => c.id === body.id);
    if (at < 0) return { status: 404, json: { error: "thread_not_found" } };
    stored.consumed = true;
    threads.splice(at, 1);
    return { status: 200, json: { id: body.id } };
  }));
  api.on("POST", "/v1/chat/threads/rename", (req) => owned(req, (shop) => {
    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body) || !("id" in body) || !("title" in body) ||
        !Object.keys(body).every((k) => k === "id" || k === "title" || k === "expectedShop") ||
        typeof body.id !== "string" || typeof body.title !== "string") {
      return { status: 400, json: { error: "invalid_request" } };
    }
    if ("expectedShop" in body && body.expectedShop !== shop) return { status: 409, json: { error: "shop_mismatch" } };
    const trimmed = body.title.trim();
    if (!trimmed || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(trimmed)) return { status: 400, json: { error: "invalid_title" } };
    if ([...trimmed].length > 80) return { status: 400, json: { error: "title_too_long", maxChars: 80 } };
    if (served.chatRenameRefusal) return served.chatRenameRefusal;
    const c = served.chat[shop]?.find((x) => x.id === body.id);
    if (!c) return { status: 404, json: { error: "thread_not_found" } };
    c.title = trimmed;
    c.titleCustom = true;
    return { status: 200, json: { thread: { ...view(c), titleCustom: true } } };
  }));
  api.on("POST", "/v1/chat/threads/title", (req) => owned(req, (shop) => {
    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body) || !("id" in body) ||
        !Object.keys(body).every((k) => k === "id" || k === "expectedShop") || typeof body.id !== "string") {
      return { status: 400, json: { error: "invalid_request" } };
    }
    if ("expectedShop" in body && body.expectedShop !== shop) return { status: 409, json: { error: "shop_mismatch" } };
    const c = served.chat[shop]?.find((x) => x.id === body.id);
    if (!c) return { status: 404, json: { error: "thread_not_found" } };
    if (c.titleCustom || c.titleGenerated) return { status: 200, json: { thread: view(c), generated: false } };
    c.titleGenerated = true;
    const next = served.chatTitle?.(c)?.trim() ?? "";
    if (!next) return { status: 200, json: { thread: view(c), generated: false } };
    c.title = next;
    return { status: 200, json: { thread: view(c), generated: true } };
  }));
}

const WORK: Record<string, readonly ActionKind[]> = { nam: ["reply"], pim: ["draft", "send"], ton: ["brief", "draft", "send", "pay", "delete"] };

/** What apps/api's `routines.ts` answers a session that makes or removes a routine (`POST /v1/routines`, `/v1/routines/remove`): the
 *  package builds the routine and the API names who runs it, a body is exactly the fields the route reads, a team keeps at most 50,
 *  and a routine that is not there is 404. */
function ownerRoutineRoutes(api: FakeApi, owned: Owned, now: () => number): void {
  let made = 0;
  const createIdsByShop = new Map<string, { id: string; routineId: string; fingerprint: string }[]>();
  api.on("POST", "/v1/routines", (req) =>
    owned(req, (shop, w) => {
      const body = req.body;
      const FIELDS = ["name", "action", "trigger", "timeZone", "asksFirst", "member", "draft", "createId"];
      if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).every((k) => FIELDS.includes(k))) return { status: 400, json: { error: "invalid_request" } };
      const input = body as Record<string, unknown>;
      if (input.asksFirst !== undefined && typeof input.asksFirst !== "boolean") return { status: 400, json: { error: "invalid_request" } };
      if (Object.hasOwn(input, "draft") && input.draft !== true) return { status: 400, json: { error: "invalid_request" } };
      if (Object.hasOwn(input, "createId") && (typeof input.createId !== "string" || !/^[a-zA-Z0-9._-]{1,64}$/.test(input.createId))) {
        return { status: 400, json: { error: "invalid_request" } };
      }
      const isDraft = input.draft === true;
      const built = createRoutine({
        id: `rt-made-${String(made + 1).padStart(4, "0")}`,
        name: input.name as string,
        action: input.action as ActionKind,
        trigger: input.trigger as Trigger,
        ...(input.timeZone !== undefined ? { timeZone: input.timeZone as string } : {}),
        ...(input.asksFirst !== undefined ? { asksFirst: input.asksFirst } : {}),
      });
      if (!built.ok) return { status: 400, json: { error: built.reason } };
      const { routine } = built;
      const member = input.member === undefined ? (routine.action === "reply" ? "nam" : "ton") : input.member;
      if (typeof member !== "string" || !(member in WORK)) return { status: 400, json: { error: "unknown_member" } };
      if (!WORK[member].includes(routine.action)) return { status: 400, json: { error: "wrong_member" } };
      const createId = typeof input.createId === "string" ? input.createId : undefined;
      const canonicalTrigger =
        routine.trigger.kind === "weekly"
          ? { kind: "weekly", weekdays: [...new Set(routine.trigger.weekdays)].sort((a, b) => a - b), at: routine.trigger.at }
          : routine.trigger.kind === "daily"
            ? { kind: "daily", at: routine.trigger.at }
            : routine.trigger.kind === "monthly"
              ? { kind: "monthly", day: routine.trigger.day, at: routine.trigger.at }
              : routine.trigger.kind === "window"
                ? { kind: "window", from: routine.trigger.from, to: routine.trigger.to }
                : { kind: "stockBelow", threshold: routine.trigger.threshold };
      const fingerprint = JSON.stringify({
        name: routine.name,
        action: routine.action,
        trigger: canonicalTrigger,
        timeZone: routine.timeZone,
        asksFirst: routine.asksFirst,
        member,
        paused: isDraft,
        pausedReason: isDraft ? "draft" : null,
      });
      if (createId !== undefined) {
        const records = createIdsByShop.get(shop) ?? [];
        const prior = records.find((r) => r.id === createId);
        if (prior) {
          if (prior.fingerprint === fingerprint) {
            const existing = w.routines.find((r) => r.id === prior.routineId);
            if (existing) return { status: 200, json: { routine: existing } };
          }
          return { status: 409, json: { error: "create_id_reused" } };
        }
      }
      if (w.routines.length >= 50) return { status: 409, json: { error: "full" } };
      made += 1;
      const next = isDraft ? null : nextRun(routine, now());
      const view: Record<string, unknown> = {
        ...routine,
        member,
        when: describeTrigger(routine),
        paused: isDraft,
        ...(isDraft ? { pausedReason: "draft" } : {}),
        ...(createId !== undefined ? { createId } : {}),
        next: next === null ? null : iso(next),
        ...(routine.trigger.kind === "stockBelow" ? { waitsFor: "stock_feed" } : {}),
        createdAt: iso(now()),
        lastRun: null,
        allowance: null,
        allowable: routine.action === "reply" && routine.trigger.kind === "window" && isNightWindow(routine.trigger.from, routine.trigger.to),
      };
      w.routines.push(view);
      if (createId !== undefined) {
        const records = [...(createIdsByShop.get(shop) ?? []), { id: createId, routineId: routine.id, fingerprint }].slice(-32);
        createIdsByShop.set(shop, records);
      }
      return { status: 200, json: { routine: view } };
    }),
  );
  // The owner's night-replies allowance (apps/api, item 237j): a body of exactly the fields the route reads, a refusal for a routine
  // that does not reply or does not run across midnight, and the routine as it now stands. Granting twice, or taking back what is not
  // there, answers it unchanged.
  const exactly = (body: unknown, keys: readonly string[]): body is Record<string, unknown> =>
    !!body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length === keys.length && keys.every((k) => k in (body));
  api.on("POST", "/v1/routines/allowance", (req) =>
    owned(req, (_shop, w) => {
      const body = req.body;
      if (!exactly(body, ["routineId", "scope"]) || body.scope !== "order_status_reply" || typeof body.routineId !== "string") return { status: 400, json: { error: "invalid_request" } };
      const routine = w.routines.find((r) => r.id === body.routineId);
      if (!routine) return { status: 404, json: { error: "not_found" } };
      const trigger = routine.trigger as { kind?: string; from?: string; to?: string };
      if (routine.action !== "reply") return { status: 409, json: { error: "not_a_reply_routine" } };
      if (trigger.kind !== "window" || !isNightWindow(trigger.from, trigger.to)) return { status: 409, json: { error: "not_a_night_window" } };
      routine.allowance ??= { id: "al-0001", scope: "order_status_reply", from: trigger.from, to: trigger.to, timeZone: routine.timeZone, grantedAt: iso(now()) };
      return { status: 200, json: { routine } };
    }),
  );
  // Run it again (apps/api, item 237t): exactly `{ routineId, press, pressedAt }`, the same press with its own time answering the run it
  // started, the same id with another time refused `press_mismatch` (crpress), a paused routine refused with its reason, and the run as
  // it ended, put on the routine as its last run.
  const pressed = new Map<string, Record<string, unknown>>();
  const pressedAt = new Map<string, number>();
  api.on("POST", "/v1/routines/run", (req) =>
    owned(req, (shop, w) => {
      const body = req.body;
      if (exactly(body, ["routineId", "press"])) return { status: 400, json: { error: "update_required" } };
      if (!exactly(body, ["routineId", "press", "pressedAt"]) || typeof body.routineId !== "string" || typeof body.press !== "string" || typeof body.pressedAt !== "number") return { status: 400, json: { error: "invalid_request" } };
      const routine = w.routines.find((r) => r.id === body.routineId);
      if (!routine) return { status: 404, json: { error: "not_found" } };
      // As the real API searches: under the shop and the routine, so one press id on another routine is its own press.
      const memory = `${shop}\u0000${body.routineId}\u0000${body.press}`;
      const done = pressed.get(memory);
      if (done && pressedAt.get(memory) !== body.pressedAt) return { status: 409, json: { error: "press_mismatch" } };
      if (done) return { status: 200, json: { run: done } };
      if (routine.paused) return { status: 409, json: { error: "routine_paused" } };
      const run = { routineId: routine.id, instant: iso(now()), status: "done", member: routine.member, taskId: `task-run-${pressed.size + 1}`, at: iso(now()), press: body.press };
      pressed.set(memory, run);
      pressedAt.set(memory, body.pressedAt);
      routine.lastRun = run;
      return { status: 200, json: { run } };
    }),
  );
  api.on("POST", "/v1/routines/allowance/revoke", (req) =>
    owned(req, (_shop, w) => {
      const body = req.body;
      if (!exactly(body, ["routineId"]) || typeof body.routineId !== "string") return { status: 400, json: { error: "invalid_request" } };
      const routine = w.routines.find((r) => r.id === body.routineId);
      if (!routine) return { status: 404, json: { error: "not_found" } };
      routine.allowance = null;
      return { status: 200, json: { routine } };
    }),
  );
  // The owner's Not now on the offered allowance (item 237p): exactly `{ routineId }`, and the routine no longer offers it.
  api.on("POST", "/v1/routines/allowance/decline", (req) =>
    owned(req, (_shop, w) => {
      const body = req.body;
      if (!exactly(body, ["routineId"]) || typeof body.routineId !== "string") return { status: 400, json: { error: "invalid_request" } };
      const routine = w.routines.find((r) => r.id === body.routineId);
      if (!routine) return { status: 404, json: { error: "not_found" } };
      routine.allowanceOffer = false;
      return { status: 200, json: { routine } };
    }),
  );
  // Removing one takes the shared removal approval (item 238b): `/v1/routines/removal` opens the exact ask, `/removal/decision`
  // settles it once, and `/v1/routines/remove` takes exactly `{ routineId, approval }` and consumes the yes with the removal.
  const exact = (body: unknown, keys: readonly string[]): body is Record<string, unknown> =>
    !!body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length === keys.length && keys.every((k) => k in body);
  const removals = new Map<string, { shop: string; record: ApprovalRecord; consumed: boolean }>();
  let seq = 0;
  api.on("POST", "/v1/routines/removal", (req) =>
    owned(req, (shop, w) => {
      if (!exact(req.body, ["routineId", "name"]) || typeof req.body.routineId !== "string") return { status: 400, json: { error: "invalid_request" } };
      const body = req.body as { routineId: string; name: string };
      const routine = w.routines.find((r) => r.id === body.routineId);
      if (!routine) return { status: 404, json: { error: "not_found" } };
      if (routine.name !== body.name) return { status: 409, json: { error: "routine_changed" } };
      const id = `routine-removal-${++seq}`;
      const opened = openTransition(undefined, { id, kind: "command", expiresAt: Date.now() + 600_000,
        detail: { action: "routine.remove", tenant: shop, shopName: shop, routineId: body.routineId, name: body.name },
        options: [{ id: "remove", label: "Remove routine", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
      }, Date.now());
      if (!opened.result.ok || !opened.next) throw new Error("not_opened");
      removals.set(id, { shop, record: opened.next, consumed: false });
      return { status: 200, json: { request: opened.result.request } };
    }),
  );
  api.on("POST", "/v1/routines/removal/decision", (req) =>
    owned(req, (shop) => {
      if (!exact(req.body, ["approval", "seenRevision", "approve"])) return { status: 400, json: { error: "invalid_request" } };
      const body = req.body as { approval: string; seenRevision: number; approve: boolean };
      const held = removals.get(body.approval);
      if (!held || held.shop !== shop) return { status: 404, json: { error: "approval_not_found" } };
      const decided = decideTransition(held.record, { requestId: body.approval, seenRevision: body.seenRevision,
        optionId: body.approve ? "remove" : "keep", decidedBy: "test-owner", role: "owner" }, { now: Date.now(), running: {} });
      if (!decided.result.ok) return { status: decided.result.refused === "expired" ? 410 : 409,
        json: { error: decided.result.refused === "expired" ? "approval_expired" : decided.result.refused } };
      if (decided.next) held.record = decided.next;
      return { status: 200, json: { decision: decided.result.decision } };
    }),
  );
  api.on("POST", "/v1/routines/remove", (req) =>
    owned(req, (shop, w) => {
      const body = req.body as Record<string, unknown> | undefined;
      if (!exact(body, ["routineId", "approval"]) || typeof body.routineId !== "string" || !/^rt-[0-9a-z-]{1,64}$/.test(body.routineId) ||
          typeof body.approval !== "string") {
        return { status: 400, json: { error: "invalid_request" } };
      }
      const held = removals.get(body.approval);
      if (!held || held.shop !== shop) return { status: 404, json: { error: "approval_not_found" } };
      if ((held.record.request.detail as { routineId: string }).routineId !== body.routineId) return { status: 409, json: { error: "approval_mismatch" } };
      if (held.consumed) return { status: 409, json: { error: "approval_consumed" } };
      if (held.record.request.expiresAt! <= Date.now()) return { status: 410, json: { error: "approval_expired" } };
      if (held.record.status !== "decided" || held.record.decision.optionId !== "remove") return { status: 409, json: { error: "approval_required" } };
      const at = w.routines.findIndex((r) => r.id === body.routineId);
      if (at < 0) return { status: 404, json: { error: "not_found" } };
      // The yes names the routine as the owner saw it: one renamed since is another question, and the yes is not spent on it.
      if (w.routines[at].name !== (held.record.request.detail as { name: string }).name) return { status: 409, json: { error: "routine_changed" } };
      held.consumed = true;
      w.routines.splice(at, 1);
      return { status: 200, json: { removed: body.routineId } };
    }),
  );
}

/** A socket as the page's WebSocket behaves for the live feed (feed.ts), driven by the test: it opens, takes messages and
 *  drops only when told, and records what was sent on it and how it was closed. */
export class FakeSocket implements FeedSocket {
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {}
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  opened(): void {
    this.onopen?.();
  }
  says(data: unknown): void {
    this.onmessage?.({ data });
  }
  drops(code = 1006): void {
    this.onerror?.();
    this.onclose?.({ code });
  }
  /** The ticket the socket was opened with, from its protocol entry. */
  get ticket(): string | undefined {
    return this.protocols.find((p) => p.startsWith(TICKET_PROTOCOL))?.slice(TICKET_PROTOCOL.length);
  }
}

/** Opens fake sockets, keeping each one in the order opened. */
export function socketOpener(): { sockets: FakeSocket[]; open: (url: string, protocols: string[]) => FakeSocket } {
  const sockets: FakeSocket[] = [];
  return { sockets, open: (url, protocols) => {
    const socket = new FakeSocket(url, protocols);
    sockets.push(socket);
    return socket;
  } };
}
