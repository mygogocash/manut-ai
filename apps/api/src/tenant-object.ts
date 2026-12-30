import { DurableObject } from "cloudflare:workers";
import { approvalIndexRoute, forgetIndexed, readyOnFirstTask, stepBackfill, wipeApprovalIndex } from "./approval-index";
import { artifactTenantRoute, wipeArtifactsTenant } from "./artifact-store";
import { madeTenantRoute, wipeMadeTenant } from "./made-store";
import { actorOr, auditPut, auditTenantRoute, wipeAuditTenant } from "./audit-log";
import { readJsonBody } from "./body";
import { chatTenantRoute, wipeChatTenant } from "./chat-store";
import { asksExpired, chatLinkTenantRoute, nextAskSweepAt, sweepExpiredAsks, wipeChatLinksTenant } from "./chat-link-store";
import { isValidTenant } from "./companies";
import { FEED_CLOSE, ShopFeed } from "./feed";
import type { AttentionItem } from "./inbound";
import { memoryTenantRoute, wipeMemoryTenant } from "./memory-store";
import { nextNoticeAt, noticesUnsent, sendCapNotices } from "./model-alerts";
import { holdsExpired, isRequestKey, modelTenantRoute, nextSweepAt, sweepExpiredHolds, wipeModelTenant } from "./model-meter";
import { ownerLineTenantRoute } from "./owner-line-store";
import { peopleTenantRoute, wipePeopleTenant } from "./people-store";
import { pilotTenantRoute, wipePilotTenant } from "./pilot-store";
import { askerOn, pausedReminder, type RoutineState, routineStateKey, routineTenantRoute, wipeRoutineTenant } from "./routine-store";
import { answerStyleTenantRoute, wipeAnswerStyleTenant } from "./answer-style-store";
import { suggestionTenantRoute, wipeSuggestionsTenant } from "./suggestion-store";
import { summaryTenantRoute, wipeSummaryTenant } from "./summary-store";
import { multiJobTenantRoute, wipeMultiJobTenant } from "./multi-job";
import { teamMailTenantRoute, wipeTeamMailTenant } from "./team-mail-service";
import { takeUnheard, updatesTenantRoute, wipeUpdatesTenant } from "./update-store";
import type { TenantDataEnv } from "./tenant-data";
import { errorCode } from "./log-safe";
import { nextPushAt, notifyTenantRoute, pruneRegistrations, pushDue, recordEvent, sendPending,
  wipeNotifyTenant, type WorkspaceKind } from "./workspace-push";

const MAX_BODY_BYTES = 256 * 1024;

/// The tenant a write's JSON body names, from a copy of the request, or null when it names none that is valid. Read only
/// to tell a push which workspace an event belongs to (workspace-push.ts); the route itself checks the body again.
async function tenantNamed(copy: Request): Promise<string | null> {
  try {
    const body = await copy.json<{ tenant?: unknown }>();
    return isValidTenant(body.tenant) ? body.tenant : null;
  } catch {
    return null;
  }
}

/// How many first-week questions wait for an answer (routine-store.ts).
function unansweredQuestions(kv: SyncKvStorage, tenant: string): number {
  const state = kv.get<RoutineState>(routineStateKey(tenant));
  return (state?.questions ?? []).filter((question) => question.answeredAt === undefined).length;
}
/// The alarm is never set sooner than this from now, so work that is already late (a hold whose expiry passed with no
/// alarm set) or keeps failing (a notice AuthObject will not take) comes back once a minute, never in a loop.
const ALARM_FLOOR_MS = 60 * 1000;

/// One job the object's single alarm runs: whether it has work now, when it next will (epoch ms, or null for never),
/// and the work itself, which does whatever is due when it runs.
type AlarmJob = {
  name: string;
  due(kv: SyncKvStorage, nowMs: number): boolean;
  nextAt(kv: SyncKvStorage, nowMs: number): number | null;
  run(nowMs: number): Promise<void>;
};
/// Attention items kept per tenant, newest last. Older items fall off rather
/// than growing the record without bound; the inbox shows recent changes.
const MAX_ATTENTION_ITEMS = 200;
/// Delivery ids remembered per tenant for deduplication. A replay has to
/// land inside the one-minute timestamp window and Linear's own retries end
/// within about seven hours, so this many recent ids covers both with room
/// to spare for one tenant's sandbox workspace.
const MAX_REMEMBERED_DELIVERIES = 1000;
/// In-memory Stop markers for active chat streams live in Durable Object RAM for two minutes (zero storage writes).
const CHAT_STOP_TTL_MS = 2 * 60 * 1000;
const MAX_CHAT_STOPS = 1_000;

/// Per-tenant state: cloud-work consent, the task index for export and
/// deletion, the approval lookup that says which task holds each approval
/// request (approval-index.ts), inbound attention items, and the deletion
/// tombstone. Split out
/// of AuthObject (M4 phase 1): sessions and flags stay global because the
/// Worker learns the tenant from the session and ops controls are
/// environment-wide, but everything keyed by tenant lives here, addressed
/// `t:${tenant}` (`t:operator` for the tenantless operator path). Storage
/// keys keep their `consent:` / `tenant-tasks:` / `tomb:` prefixes
/// unchanged; inbound items add `attention:` and `attention-deliveries:`.
///
/// The object's one alarm serves every job in `jobs`, set for whichever is due
/// first. Before the model gateway's sweep it had no alarm: nothing else kept
/// here (the pilot's records, routines, people, memory, the audit log) schedules
/// anything, since routines' clocks are the ScheduleObject's alarm and the
/// session sweep is AuthObject's. A job added later goes in `jobs`.
///
/// It also holds the shop's live feed (feed.ts): the sockets of the desktops
/// that follow the shop, accepted with the hibernation API, and pinged after
/// each write here that a screen reads, and after a task object says one of
/// its own changed (`POST /feed/touch`).
export class TenantObject extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    // The runtime answers a feed socket's keepalive itself, so a desktop that keeps its socket alive never wakes the
    // object and is never billed for its time (docs/turning-on.md).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // An object that wakes with work and no alarm sets one: holds made before the sweep existed, or an alarm lost.
    // not awaited, as a constructor cannot: the runtime holds every request until it is done, and a throw resets the object
    void ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) === null) await this.arm();
    });
  }

  /// The shop's live feed. Every socket keeps what it needs in its attachment, so this instance holds nothing a socket
  /// would lose when the object hibernates.
  private readonly feed = new ShopFeed(this.ctx, this.env as unknown as ConstructorParameters<typeof ShopFeed>[1]);

  private get tenantEnv(): Pick<TenantDataEnv, "AUTH"> {
    return this.env as unknown as Pick<TenantDataEnv, "AUTH">;
  }

  /// The task objects, which the approval lookup's backfill reads (approval-index.ts).
  private get taskEnv(): Pick<TenantDataEnv, "TASK"> {
    return this.env as unknown as Pick<TenantDataEnv, "TASK">;
  }

  /// The tenants whose backfill has a step running now. A second read while one runs leaves it to finish rather than
  /// read the same tasks again; the step's own check of its place keeps two steps from both writing either way.
  private readonly backfilling = new Set<string>();

  /// In-memory Stop markers for streaming chat turns, keyed by `${tenant}\0${requestId}` -> expiry epoch ms.
  /// Kept strictly in RAM so cross-isolate Stop works with zero DO storage writes and zero migrations.
  private readonly chatStops = new Map<string, number>();

  /// The model gateway's two jobs: the sweep, which charges every reservation
  /// nothing settled in time as abandoned (model-meter.ts), and sending the
  /// shop's crossings of its cap to the cross-shop record (model-alerts.ts).
  private readonly jobs: readonly AlarmJob[] = [
    {
      name: "model-sweep",
      due: holdsExpired,
      nextAt: (kv) => nextSweepAt(kv),
      run: async (nowMs) => {
        sweepExpiredHolds(this.ctx.storage, nowMs);
      },
    },
    {
      // Share asks past their kept time (chat-link-store.ts), which no other path removes without a new ask.
      name: "share-ask-sweep",
      due: asksExpired,
      nextAt: (kv) => nextAskSweepAt(kv),
      run: async (nowMs) => {
        sweepExpiredAsks(this.ctx.storage.kv, nowMs);
      },
    },
    {
      name: "cap-notices",
      due: (kv) => noticesUnsent(kv),
      nextAt: nextNoticeAt,
      run: () => sendCapNotices(this.ctx.storage, this.tenantEnv),
    },
    {
      // A burst of the workspace's events, sent once it has gathered (workspace-push.ts, item 349).
      name: "workspace-push",
      due: pushDue,
      nextAt: (kv) => nextPushAt(kv),
      run: (nowMs) => sendPending(this.ctx.storage, this.env, nowMs),
    },
    {
      // A feed socket's hour: closed with 4000 so its desktop opens it again, which checks its session and the switch.
      // With no socket open it has no next time, so a shop nobody follows keeps the alarm it had.
      name: "feed-renew",
      due: (_kv, nowMs) => this.feed.renewDue(nowMs),
      nextAt: () => this.feed.nextRenewAt(),
      run: async (nowMs) => this.feed.renew(nowMs),
    },
  ];

  /// Runs every job with work now, then sets the alarm for the next. One job's
  /// failure never stops another: its work is still there, so the alarm comes
  /// back for it.
  override async alarm(): Promise<void> {
    const nowMs = Date.now();
    for (const job of this.jobs) {
      if (!job.due(this.ctx.storage.kv, nowMs)) continue;
      try {
        await job.run(nowMs);
      } catch (error) {
        // its code, never its free text (log-safe.ts)
        console.error("tenant alarm job failed", job.name, errorCode(error));
      }
    }
    // A job can post to Manut's feed too (an expired model hold that takes the month past 80%), and no request follows it.
    if (takeUnheard(this.ctx.storage.kv)) this.feed.touch();
    await this.arm();
  }

  /// Sets the alarm for the soonest moment any job has work, never sooner than
  /// `ALARM_FLOOR_MS` from now, or clears it when none has. It awaits only
  /// storage, so no other request can run in between and leave it stale.
  private async arm(): Promise<void> {
    const nowMs = Date.now();
    let soonest: number | null = null;
    for (const job of this.jobs) {
      const next = job.nextAt(this.ctx.storage.kv, nowMs);
      if (next !== null && (soonest === null || next < soonest)) soonest = next;
    }
    const current = await this.ctx.storage.getAlarm();
    if (soonest === null) {
      if (current !== null) await this.ctx.storage.deleteAlarm();
      return;
    }
    const at = Math.max(soonest, nowMs + ALARM_FLOOR_MS);
    // An alarm already set for a coming moment before `at` stays: the floor spaces a fresh alarm from now, and moving an
    // earlier one later on every event would let a steady trickle of events postpone a burst's push for ever. Only an alarm
    // that is not sooner than the work needs (`soonest <= current`) stays: one left over from work that has since closed
    // (a model hold released) moves on to the next work, as it always did. When it
    // goes off the jobs are checked and the alarm set again, so keeping it early costs nothing.
    if (current !== null && current > nowMs && current < at && soonest <= current) return;
    if (current !== at) await this.ctx.storage.setAlarm(at);
  }

  /// Every request, then the feed's ping for any post of Manut's feed one of them wrote (update-store.ts, `takeUnheard`), so
  /// a producer deep in another store needs no way to the feed of its own.
  override async fetch(request: Request): Promise<Response> {
    const response = await this.route(request);
    if (takeUnheard(this.ctx.storage.kv)) this.feed.touch();
    return response;
  }

  private async route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/consent") {
      return this.consent(request);
    }
    if (request.method === "GET" && url.pathname === "/consent") {
      return this.readConsent(url);
    }
    if (request.method === "POST" && url.pathname === "/index") {
      return this.indexTask(request);
    }
    if (request.method === "GET" && url.pathname === "/index") {
      return this.readIndex(url);
    }
    if (request.method === "POST" && url.pathname === "/attention") {
      return this.recordAttention(request);
    }
    if (request.method === "GET" && url.pathname === "/attention") {
      return this.readAttention(url);
    }
    if (request.method === "POST" && url.pathname === "/tenant-wipe") {
      return this.tenantWipe(request);
    }
    // Owner messages on LINE for this shop (owner-line-store.ts): the owner's link, cards and morning briefs, kept in
    // the pilot records below.
    if (url.pathname.startsWith("/pilot-owner/")) {
      return ownerLineTenantRoute(this.ctx.storage, request, url);
    }
    // Manut AI pilot records for this tenant (pilot-store.ts).
    if (url.pathname.startsWith("/pilot/")) {
      // A new shop made from a template stores its first-week questions in this one write, so the push hears of them here
      // as well as from `/routines/template` (item 349).
      const makesShop = request.method === "POST" && url.pathname === "/pilot/shop";
      const tenant = makesShop ? await tenantNamed(request.clone()) : null;
      const questionsBefore = tenant === null ? 0 : unansweredQuestions(this.ctx.storage.kv, tenant);
      const response = await pilotTenantRoute(this.ctx.storage, request, url);
      if (tenant !== null && response.ok && unansweredQuestions(this.ctx.storage.kv, tenant) > questionsBefore) {
        await this.pushEvent(tenant, "question").catch(() => undefined);
      }
      return response;
    }
    // The model gateway's ledger for this tenant: cap, monthly spend, open
    // reservations and one metering record per call (model-meter.ts). A write
    // can open or close a reservation and queue a crossing for the cross-shop
    // record, so after one the crossing is sent and the alarm set.
    if (url.pathname.startsWith("/model/")) {
      const response = await modelTenantRoute(this.ctx.storage, request, url);
      if (request.method !== "GET") {
        await sendCapNotices(this.ctx.storage, this.tenantEnv, { dueBy: Date.now() });
        await this.arm();
      }
      return response;
    }
    // The team's routines and their runs, whether the team is paused, and a shop template's first-week questions
    // (routine-store.ts). A write the desktop reads, its routines, its team and each routine's latest run, pings the feed.
    if (url.pathname === "/routines" || url.pathname.startsWith("/routines/")) {
      // What a push needs to know of the write (item 349): the tenant it names, and how many first-week questions waited
      // before it, read before the write so a template that adds questions is told apart from one that adds none.
      const tenant = request.method === "POST" ? await tenantNamed(request.clone()) : null;
      const questionsBefore = tenant === null ? 0 : unansweredQuestions(this.ctx.storage.kv, tenant);
      const response = await routineTenantRoute(this.ctx.storage, request, url);
      if (request.method !== "GET" && response.ok) this.feed.touch();
      if (tenant !== null && response.ok) {
        await this.routineEvents(tenant, url.pathname, response.clone(), questionsBefore).catch(() => undefined);
      }
      return response;
    }
    // A person's workspace notifications (workspace-push.ts, item 349): their device, their settings, and an event from one
    // of the shop's task objects.
    if (url.pathname.startsWith("/notify/")) {
      return notifyTenantRoute(this.ctx.storage, request, url, () => this.arm());
    }
    // The shop's audit log: who did what and when, metadata only (audit-log.ts).
    if (url.pathname === "/audit" || url.pathname.startsWith("/audit/")) {
      return auditTenantRoute(this.ctx.storage, request, url);
    }
    // What the team knows about the shop: its facts, and the owner's say over each (memory-store.ts).
    if (url.pathname === "/memory" || url.pathname.startsWith("/memory/")) {
      return memoryTenantRoute(this.ctx.storage, request, url);
    }
    // Manut's update feed: short posts about what already happened at the shop (update-store.ts). A read first looks for a
    // long pause's reminder (routine-store.ts).
    if (url.pathname === "/updates" || url.pathname.startsWith("/updates/")) {
      return updatesTenantRoute(this.ctx.storage, request, url, pausedReminder);
    }
    // The owner's switch for Manut's daily summary, which posts to the feed above (summary-store.ts).
    if (url.pathname === "/summary") {
      return summaryTenantRoute(this.ctx.storage, request, url);
    }
    // The workspace's answer style (item 237x, Settings › How Manut answers): tone, length and bounded instructions.
    if (url.pathname === "/answer-style") {
      return answerStyleTenantRoute(this.ctx.storage, request, url);
    }
    // Manut's proactive job suggestions: dismissed and started keys per workspace (item 383e).
    if (url.pathname === "/suggestions" || url.pathname.startsWith("/suggestions/")) {
      return suggestionTenantRoute(this.ctx.storage, request, url);
    }
    // Member-to-member mail inside this workspace (item 385b, team-mail-service.ts).
    if (url.pathname.startsWith("/team-mail/")) {
      return teamMailTenantRoute(this.ctx.storage, request, url);
    }
    // Multi-member job dependency coordination inside this workspace (item 385d, multi-job.ts).
    if (url.pathname.startsWith("/multi-job/")) {
      return multiJobTenantRoute(this.ctx.storage, request, url);
    }
    // Buddy's chat with the owner: its threads, their messages and the hour's count (chat-store.ts). A kept exchange, a request
    // given to the team among them (item 383c1), and a removed thread ping the live feed (item 342a), so a phone shows Manut's
    // answer, sent from another device, without waiting for its minute's read. The chat lives in this object, so the ping is
    // this object's own, costs no call, and happens only once the write committed: a refusal, an admit or an approval step
    // pings nothing, nor does a job whose line was there already (200, where one just written is 201). A pin set or cleared
    // pings too (item 343), so the person's other device moves the chat in or out of its Pinned section.
    if (url.pathname === "/chat/stop" || url.pathname === "/chat/stop/check") {
      return this.chatStopRoute(request, url);
    }
    if (url.pathname.startsWith("/chat/")) {
      const response = await chatTenantRoute(this.ctx.storage, request, url);
      const shown = url.pathname === "/chat/jobs/keep" ? response.status === 201
        : response.ok && ["/chat/commit", "/chat/delete", "/chat/pin"].includes(url.pathname);
      if (request.method === "POST" && shown) this.feed.touch();
      return response;
    }
    // The people around the shop: the owner's helpers, invites, cover and notes passed on (people-store.ts). A change to
    // the record pings the feed: a note passed on shows on an ask, a helper's new device is told after the owner's next
    // read, and the ping's own check of every socket's session closes the ones the change ended (feed.ts). A session check
    // only reads, and pings nothing.
    if (url.pathname === "/people" || url.pathname.startsWith("/people/")) {
      return peopleTenantRoute(this.ctx.storage, request, url, () => {
        this.feed.touch();
        // A device that signed out, a helper the owner removed or an account the operator unlinked ends its sessions, and
        // with them the pushes registered under them (workspace-push.ts).
        this.quietly("notify prune", () => pruneRegistrations(this.ctx.storage.kv, Date.now()));
      });
    }
    // The shop's artifact links: its pages published as links anyone with them can open, and the public read's lookup
    // (artifact-store.ts). A link names this object by its own id, which the store is given to write into a new link.
    if (url.pathname === "/artifacts" || url.pathname.startsWith("/artifacts/")) {
      return artifactTenantRoute(this.ctx.storage, request, url, this.ctx.id.toString());
    }
    // What the team made and the app keeps: a member's pages and sheets, and their removal asks (made-store.ts, item 237q2).
    if (url.pathname === "/made" || url.pathname.startsWith("/made/")) {
      return madeTenantRoute(this.ctx.storage, request, url);
    }
    // The shop's chat links: read-only copies of its conversations, which anyone with the link can read for seven days, and
    // the public read's lookup (chat-link-store.ts). A link names this object by its own id, as an artifact link does.
    if (url.pathname === "/chat-links" || url.pathname.startsWith("/chat-links/")) {
      const answer = await chatLinkTenantRoute(this.ctx.storage, request, url, this.ctx.id.toString());
      // A new ask has a kept time the alarm must come back for (`share-ask-sweep`).
      if (request.method === "POST") await this.arm().catch((error: unknown) => console.error("tenant alarm step failed", "arm", errorCode(error)));
      return answer;
    }
    // Which task holds each of the shop's approval requests, and which may still be open (approval-index.ts).
    if (request.method === "POST" && url.pathname === "/approvals/backfill") {
      return this.backfillStep(request);
    }
    if (url.pathname.startsWith("/approvals/")) {
      const askedCopy = request.clone();
      // Who asks is the team's word, read in the lookup's own transaction (routine-store.ts `askerOn`, item 373).
      const response = await approvalIndexRoute(this.ctx.storage, request, url, askerOn);
      // A request about to open is new to the shop's Needs you. What a read learned (`/approvals/learned`) pings nothing:
      // the read that learned it already answered from the tasks, so a ping would only make reads beget reads.
      if (request.method === "POST" && url.pathname === "/approvals/asked" && response.ok) {
        this.feed.touch();
        // And it waits for the owner and the helpers, who hear of it by push (item 349). Only the write that made the
        // lookup's entry counts: a retry after a lost answer finds it there and is not a second approval.
        const tenant = await tenantNamed(askedCopy);
        const made = (await response.clone().json().catch(() => ({}))) as { created?: unknown };
        if (tenant !== null && made.created === true) await this.pushEvent(tenant, "approval");
      }
      return response;
    }
    // The shop's live feed (feed.ts): a ticket the Worker mints, the socket it opens, and a task object's word that a task
    // changed.
    if (url.pathname === "/feed" || url.pathname === "/feed/ticket" || url.pathname === "/feed/touch") {
      return this.feedRoute(request, url);
    }
    if (request.method === "GET" && url.pathname === "/tombstone") {
      const tenant = url.searchParams.get("tenant") ?? "";
      if (!tenant) return Response.json({ error: "invalid_request" }, { status: 400 });
      const tombstone = await this.ctx.storage.get<{ deletedAt: string; tasksWiped: number }>(
        `tomb:${tenant}`,
      );
      return Response.json({ tombstone: tombstone ?? null });
    }
    return new Response("Method Not Allowed", { status: 405 });
  }

  /// `POST /chat/stop` and `POST /chat/stop/check` with `{ tenant, requestId }` and `x-chat: 1`:
  /// records or queries an explicit Stop for an active chat stream in DO RAM (2-minute TTL, zero storage writes).
  private async chatStopRoute(request: Request, url: URL): Promise<Response> {
    if (request.headers.get("x-chat") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    if (request.method !== "POST") return Response.json({ error: "not_found" }, { status: 404 });
    const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;
    const own = Object.keys(record);
    if (own.length !== 2 || !isValidTenant(record.tenant) || !isRequestKey(record.requestId)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const now = Date.now();
    for (const [k, exp] of this.chatStops) {
      if (exp <= now) this.chatStops.delete(k);
    }
    const key = `${record.tenant}\0${record.requestId}`;
    if (url.pathname === "/chat/stop") {
      this.chatStops.delete(key);
      this.chatStops.set(key, now + CHAT_STOP_TTL_MS);
      while (this.chatStops.size > MAX_CHAT_STOPS) {
        const oldest = this.chatStops.keys().next().value;
        if (oldest === undefined) break;
        this.chatStops.delete(oldest);
      }
      return Response.json({ ok: true });
    }
    const exp = this.chatStops.get(key);
    return Response.json({ stopped: exp !== undefined && exp > now });
  }

  /// `POST /feed/ticket`, a ticket the Worker minted for a session it checked (feed.ts `mintTicket`); `GET /feed`, the
  /// socket a ticket opens (feed.ts `openFeed`); and `POST /feed/touch`, a task object saying a change of its own reached
  /// what the screens read (feed-touch.ts `touchFeed`). Only the Worker and the shop's task objects set `x-feed`, and no
  /// client route reaches this object's paths, as for `x-inbound` and `x-people`.
  private async feedRoute(request: Request, url: URL): Promise<Response> {
    if (request.headers.get("x-feed") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    if (request.method === "POST" && url.pathname === "/feed/ticket") return this.feed.keep(request);
    if (request.method === "GET" && url.pathname === "/feed") {
      const answer = this.feed.accept(request);
      // The new socket's hour joins the alarm's jobs.
      if (answer.status === 101) await this.arm();
      return answer;
    }
    if (request.method === "POST" && url.pathname === "/feed/touch") {
      return Response.json({ listening: this.feed.touch() });
    }
    return new Response("Method Not Allowed", { status: 405 });
  }

  /// Runs `work`, which must never fail what called it: a push is a nudge about a write that already committed
  /// (workspace-push.ts), so its trouble is logged by code and goes no further.
  private quietly(what: string, work: () => unknown): void {
    try {
      work();
    } catch (error) {
      console.error("tenant push step failed", what, errorCode(error));
    }
  }

  /// One workspace event, counted for the next push, and the alarm set for it. Never throws.
  private async pushEvent(tenant: string, kind: WorkspaceKind): Promise<void> {
    this.quietly("notify event", () => recordEvent(this.ctx.storage.kv, tenant, kind, Date.now()));
    await this.arm().catch((error: unknown) => console.error("tenant push step failed", "arm", errorCode(error)));
  }

  /// The routines' writes a person hears of (item 349): a job that failed (`/routines/finish` with `failed`), a routine
  /// that stopped without the owner stopping it (`/routines/claim` settled as missed, or skipped by a switch or by
  /// consent rather than by the owner's own pause), and new first-week questions. `answer` is a copy of the write's
  /// answer, read here only.
  private async routineEvents(tenant: string, pathname: string, answer: Response, questionsBefore: number): Promise<void> {
    let body: { outcome?: unknown; ended?: unknown; run?: { status?: unknown; reason?: unknown } } = {};
    try {
      body = await answer.json<typeof body>();
    } catch {
      return;
    }
    // Only the finish that ended the run counts: a retry is answered with the same failed run and must not count again.
    if (pathname === "/routines/finish" && body.ended === true && body.run?.status === "failed") await this.pushEvent(tenant, "job_failed");
    if (pathname === "/routines/claim" && body.outcome === "settled") {
      const { status, reason } = body.run ?? {};
      // The owner's own pauses, and a workspace an operator has not counted in yet, are not news: nothing stopped.
      const expected = reason === "routine_paused" || reason === "team_paused" || reason === "member_off" ||
        reason === "member_paused" || reason === "not_counted_in";
      if (status === "missed" || (status === "skipped" && !expected)) await this.pushEvent(tenant, "routine_stopped");
    }
    if (unansweredQuestions(this.ctx.storage.kv, tenant) > questionsBefore) await this.pushEvent(tenant, "question");
  }

  /// A feed socket says nothing but the keepalive, which the runtime answers without waking the object
  /// (`setWebSocketAutoResponse` above). Anything else closes the socket (feed.ts `ShopFeed.refuse`).
  override async webSocketMessage(ws: WebSocket): Promise<void> {
    this.feed.refuse(ws);
  }

  /// Nothing to do when a feed socket closes: on this compatibility date the runtime completes the close handshake
  /// itself, and a socket keeps nothing outside its attachment, which goes with it.
  override async webSocketClose(): Promise<void> {}

  /// Explicit cloud-work consent. Absent means not consented: an app upgrade
  /// or a new device never enables cloud processing by itself.
  ///
  /// Only the owner gives or withdraws it (a signed-in session, or the pilot
  /// owner's approval link), so the audit log names the owner unless the
  /// Worker says otherwise. The entry goes into the same write as the consent.
  private async consent(request: Request): Promise<Response> {
    const parsed = await readJsonBody<{ tenant?: unknown; cloudWork?: unknown; actor?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    if (typeof body.tenant !== "string" || !body.tenant || typeof body.cloudWork !== "boolean") {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const record = { cloudWork: body.cloudWork, updatedAt: new Date().toISOString() };
    const action = body.cloudWork ? "consent.given" : "consent.withdrawn";
    const actor = actorOr(body.actor, { kind: "owner" });
    await this.ctx.storage.put({
      [`consent:${body.tenant}`]: record,
      ...(await auditPut(this.ctx.storage, body.tenant, actor ? { actor, action, subject: {}, outcome: "ok" } : null,
        action)),
    });
    return Response.json(record);
  }

  private async readConsent(url: URL): Promise<Response> {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!tenant) return Response.json({ error: "invalid_request" }, { status: 400 });
    const record = await this.ctx.storage.get<{ cloudWork: boolean; updatedAt: string }>(
      `consent:${tenant}`,
    );
    return Response.json(record ?? { cloudWork: false });
  }

  /// Task index for export and deletion. Synchronous by design: a task the
  /// index misses is a task deletion cannot prove gone.
  ///
  /// A shop's first task also marks its approval lookup complete, in the same
  /// write: a shop with no task before has no request from before the lookup
  /// existed, so it has nothing to backfill (approval-index.ts).
  private async indexTask(request: Request): Promise<Response> {
    const parsed = await readJsonBody<{ tenant?: unknown; taskId?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    if (typeof body.tenant !== "string" || !body.tenant || typeof body.taskId !== "string") {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const key = `tenant-tasks:${body.tenant}`;
    const ids = (await this.ctx.storage.get<string[]>(key)) ?? [];
    if (!ids.includes(body.taskId)) {
      await this.ctx.storage.put({ [key]: [...ids, body.taskId],
        ...readyOnFirstTask(this.ctx.storage.kv, body.tenant, ids) });
      // the approvals reads' parsed copy of the index is now old (approval-index.ts)
      forgetIndexed(this.ctx.storage, body.tenant);
      // A new task is new on History and in Mission Control. The task object pings again once it is made, within the
      // same second, so the two ride together.
      this.feed.touch();
    }
    return Response.json({ indexed: true });
  }

  /// `POST /approvals/backfill` with `{ tenant }` and `x-approvals`: one step of the shop's approval lookup's backfill
  /// (approval-index.ts, `stepBackfill`), run by an approvals read that found the lookup not ready. Answers whether the
  /// lookup is ready after it, and `busy` when a step for the shop is already running.
  private async backfillStep(request: Request): Promise<Response> {
    if (request.headers.get("x-approvals") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const parsed = await readJsonBody<{ tenant?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { tenant } = parsed.value;
    if (!isValidTenant(tenant)) return Response.json({ error: "invalid_request" }, { status: 400 });
    if (this.backfilling.has(tenant)) return Response.json({ ready: false, busy: true });
    this.backfilling.add(tenant);
    try {
      return Response.json(await stepBackfill(this.ctx.storage, this.taskEnv, tenant));
    } finally {
      this.backfilling.delete(tenant);
    }
  }

  private async readIndex(url: URL): Promise<Response> {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!tenant) return Response.json({ error: "invalid_request" }, { status: 400 });
    const ids = (await this.ctx.storage.get<string[]>(`tenant-tasks:${tenant}`)) ?? [];
    return Response.json({ taskIds: ids });
  }

  /// One attention item per inbound delivery. The delivery id is the
  /// idempotency key: a repeat, whether Linear's retry or a replay inside the
  /// timestamp window, finds its id remembered and stores nothing. Only the
  /// worker's inbound route sets `x-inbound`; no client route reaches this
  /// object's paths directly. The object's input gate keeps the read and the
  /// write below one step, so two copies of a delivery cannot both store.
  private async recordAttention(request: Request): Promise<Response> {
    if (request.headers.get("x-inbound") !== "1") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await readJsonBody<{
      tenant?: unknown;
      deliveryId?: unknown;
      connectionId?: unknown;
      eventType?: unknown;
      issueId?: unknown;
    }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    const bounded = (value: unknown): value is string =>
      typeof value === "string" && value.length > 0 && value.length <= 256;
    if (
      !bounded(body.tenant) ||
      !bounded(body.deliveryId) ||
      !bounded(body.connectionId) ||
      !bounded(body.eventType) ||
      !bounded(body.issueId)
    ) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const deliveriesKey = `attention-deliveries:${body.tenant}`;
    const deliveries = (await this.ctx.storage.get<string[]>(deliveriesKey)) ?? [];
    if (deliveries.includes(body.deliveryId)) return Response.json({ created: false });
    const item: AttentionItem = {
      id: crypto.randomUUID(),
      connectionId: body.connectionId,
      eventType: body.eventType,
      issueId: body.issueId,
      receivedAt: new Date().toISOString(),
    };
    const itemsKey = `attention:${body.tenant}`;
    const items = (await this.ctx.storage.get<AttentionItem[]>(itemsKey)) ?? [];
    await this.ctx.storage.put({
      [itemsKey]: [...items, item].slice(-MAX_ATTENTION_ITEMS),
      [deliveriesKey]: [...deliveries, body.deliveryId].slice(-MAX_REMEMBERED_DELIVERIES),
    });
    // A new note in Buddy's chat. A repeated delivery stored nothing above, and pings nothing.
    this.feed.touch();
    return Response.json({ created: true });
  }

  /// Newest first, the order an inbox reads them in.
  private async readAttention(url: URL): Promise<Response> {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!tenant) return Response.json({ error: "invalid_request" }, { status: 400 });
    const items = (await this.ctx.storage.get<AttentionItem[]>(`attention:${tenant}`)) ?? [];
    return Response.json({ items: [...items].reverse() });
  }

  /// Wipes the tenant's consent, task index, approval lookup (every entry and
  /// the backfill's place), attention items, pilot records
  /// (shop, customer messages, replies, payments), routines (the team's
  /// setup, its first-week questions and every run), model meter (cap
  /// override, monthly totals and their crossings of the cap, reservations,
  /// per-call records, and the crossings' notice for AuthObject), audit log
  /// (entries and the miss count), memory (facts and the fingerprints of
  /// forgotten texts), people (helpers, invites and every helper
  /// session, so no helper can open a deleted shop), artifact links (every
  /// page and its way in, so no link of the shop opens again), Buddy's chat
  /// (every thread, every message and the hour's count), its chat links (every copy and its way in), Manut's update
  /// feed (every post and the keys of those posted once) and the daily
  /// summary's switch, then writes a tombstone.
  /// Sessions are wiped by AuthObject through the worker; the tombstone
  /// proves the deletion happened and marks any data that reappears
  /// afterwards as new, never restored.
  private async tenantWipe(request: Request): Promise<Response> {
    if (request.headers.get("x-wipe") !== "1") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await readJsonBody<{ tenant?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    if (typeof body.tenant !== "string" || !body.tenant) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const ids = (await this.ctx.storage.get<string[]>(`tenant-tasks:${body.tenant}`)) ?? [];
    await this.ctx.storage.delete(`tenant-tasks:${body.tenant}`);
    wipeApprovalIndex(this.ctx.storage, body.tenant);
    await this.ctx.storage.delete(`consent:${body.tenant}`);
    await this.ctx.storage.delete([`attention:${body.tenant}`, `attention-deliveries:${body.tenant}`]);
    await wipePilotTenant(this.ctx.storage, body.tenant);
    await wipeRoutineTenant(this.ctx.storage, body.tenant);
    await wipeModelTenant(this.ctx.storage, body.tenant);
    await wipeMemoryTenant(this.ctx.storage, body.tenant);
    await wipePeopleTenant(this.ctx.storage, body.tenant);
    await wipeArtifactsTenant(this.ctx.storage, body.tenant);
    await wipeMadeTenant(this.ctx.storage, body.tenant);
    await wipeChatTenant(this.ctx.storage, body.tenant);
    await wipeChatLinksTenant(this.ctx.storage, body.tenant);
    // The audit wipe runs after the chat and link wipes: a link create that was still waiting on its digest and commits before
    // the thread is removed has written its audit row by now, so this wipe lists it and deletes it.
    await wipeAuditTenant(this.ctx.storage, body.tenant);
    wipeNotifyTenant(this.ctx.storage, body.tenant);
    await wipeUpdatesTenant(this.ctx.storage, body.tenant);
    await wipeSummaryTenant(this.ctx.storage, body.tenant);
    const wipedTenant = body.tenant;
    const tombstone = { deletedAt: new Date().toISOString(), tasksWiped: ids.length };
    // Persist the tombstone and delete the answer style and suggestion records atomically so no concurrent write can commit after wipe.
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.put(`tomb:${wipedTenant}`, tombstone);
      wipeAnswerStyleTenant(this.ctx.storage, wipedTenant);
      wipeSuggestionsTenant(this.ctx.storage, wipedTenant);
      wipeTeamMailTenant(this.ctx.storage, wipedTenant);
      wipeMultiJobTenant(this.ctx.storage, wipedTenant);
    });
    // The shop is gone, and so is every session that followed it: its sockets close, and each desktop learns why from
    // its next read. Clear any in-memory chat stop markers for the wiped tenant as well.
    const stopPrefix = `${wipedTenant}\0`;
    for (const key of this.chatStops.keys()) {
      if (key.startsWith(stopPrefix)) this.chatStops.delete(key);
    }
    this.feed.closeAll(FEED_CLOSE.shopDeleted, "shop_deleted");
    // Nothing the wipe left has work for the alarm, so it is cleared rather than left to wake for nothing.
    await this.arm();
    return Response.json(tombstone);
  }
}
