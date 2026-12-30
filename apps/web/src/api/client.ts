import {
  consumeWebNdjsonResponse,
  createWebRequestId,
  isWebNdjsonResponse,
  retryAfterHeaderSeconds,
  WEB_REQUEST_ID_HEADER,
  WEB_REQUEST_ID_RE,
  WEB_STREAM_ACCEPT_HEADER,
} from "./chatStream";
import {
  ApiError,
  type ApprovalView,
  type AuditPage,
  type AwayView,
  type AwaitingOwner,
  type CreatedInvite,
  type CreatedLineConnection,
  type CreatedShop,
  type DeletedShop,
  type DeletionLifetimeHours,
  type DeletionRequester,
  type DeletionView,
  type SharedChatView,
  type EmailCodeSent,
  type EmailSignIn,
  type Fact,
  type FeatureFlags,
  type HelperRemoval,
  type Identity,
  type InboundMessage,
  type InviteView,
  type JoinAnswer,
  type LinkedOwner,
  type Memory,
  type ModelAlerts,
  type ModelCap,
  type ModelUsage,
  type NewLineConnection,
  type NewModelCap,
  type NewPayment,
  type NewReply,
  type NewRoutine,
  type NewShop,
  type NewOwnerLineAccount,
  type NewSignInMembers,
  type NewSubscriptionPayment,
  type CheckoutLink,
  type Outpost,
  type OutpostCredential,
  type OutpostRemoval,
  type OwnerCard,
  type OwnerLineAccount,
  type OwnerLineStatus,
  type OwnerLinkCode,
  type Payment,
  type People,
  type PilotApi,
  type PilotGate,
  type ProposedReply,
  type ReplyAction,
  type Routine,
  type RoutineRemoval,
  type RoutinesView,
  type RoutineTrigger,
  type Shop,
  type ShopDeletion,
  type ShopExport,
  type ShopQuestion,
  type ShopQuestions,
  type ShopTemplate,
  type NewAnswer,
  type SignIn,
  type SignInRemoval,
  type SubscriptionPayment,
  type Team,
  type UnlinkedOwner,
  type WebAnswer,
  type WebSession,
  type WebShopRoute,
  type WebShop,
  type WorkerJobsPage,
} from "./types";

export type HttpApiOptions = {
  /// The API's origin, for example `https://api.example.com`. A path prefix is kept.
  origin: string;
  /// Read on every admin call, so a key entered or forgotten later takes effect at once.
  operatorKey: () => string | null;
  fetch?: typeof fetch;
};

type Request = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  admin?: boolean;
  headers?: Record<string, string>;
  /// The answer has no body (the LINE webhook).
  empty?: boolean;
  /// One of the owner's web app's routes: it sends the browser's cookies for this origin and the app's header.
  web?: boolean;
  /// Bypasses the refresh-cookie serialization queue (used strictly for urgent `POST /v1/web/chat/stop` so Stop can reach
  /// the server immediately even while a streaming chat request is still awaiting its initial response headers).
  bypassWebQueue?: boolean;
  /// How long a web request may wait for its answer's headers; `WEB_HEADERS_DEADLINE_MS` when left out.
  deadlineMs?: number;
  /// The answer holds a secret the page shows once, so the request asks the browser to keep no copy of it. The API says the
  /// same in the answer's `cache-control`; this is the other half.
  noStore?: boolean;
  /// Takes the request back when it is aborted (`ReadOptions`): the browser stops waiting for it and the call rejects as `network`.
  signal?: AbortSignal;
};

/// A trigger as its own kind takes it, field by field. The console's form holds a time for every kind, so a field that belongs to another
/// kind is left behind here and never travels; a kind this client does not know is dropped whole, and the API refuses a routine with no
/// trigger as `invalid_trigger`, as it would refuse the kind.
function triggerBody(trigger: RoutineTrigger): RoutineTrigger {
  switch (trigger.kind) {
    case "daily":
      return { kind: "daily", at: trigger.at };
    case "weekly":
      return { kind: "weekly", weekdays: [...trigger.weekdays], at: trigger.at };
    case "monthly":
      return { kind: "monthly", day: trigger.day, at: trigger.at };
    case "window":
      return { kind: "window", from: trigger.from, to: trigger.to };
    case "stockBelow":
      return { kind: "stockBelow", threshold: trigger.threshold };
  }
}

/// The shop routes `webShop` sends, as a set so a route the controls were not built for is refused before anything leaves.
const WEB_SHOP_ROUTES: ReadonlySet<string> = new Set<WebShopRoute>([
  "GET /v1/web/routines",
  "POST /v1/web/routines/pause",
  "POST /v1/web/routines/resume",
  "POST /v1/web/routines/removal",
  "POST /v1/web/routines/removal/decision",
  "POST /v1/web/routines/remove",
  "POST /v1/web/routines/allowance",
  "POST /v1/web/routines/allowance/revoke",
  "GET /v1/web/memory",
  "POST /v1/web/memory/remember",
  "POST /v1/web/memory/confirm",
  "POST /v1/web/memory/correct",
  "POST /v1/web/memory/removal",
  "POST /v1/web/memory/removal/decision",
  "POST /v1/web/memory/forget",
  "GET /v1/web/budget",
  "GET /v1/web/vault/sign-ins",
  "POST /v1/web/vault/sign-ins",
  "POST /v1/web/vault/sign-ins/password",
  "POST /v1/web/vault/sign-ins/members",
  "POST /v1/web/vault/sign-ins/rename",
  "POST /v1/web/vault/sign-ins/change",
  "POST /v1/web/vault/sign-ins/remove",
  "GET /v1/web/vault/outposts",
  "POST /v1/web/vault/outposts/rename",
  "POST /v1/web/vault/outposts/remove",
  "GET /v1/web/google",
  "POST /v1/web/google/connect",
  "POST /v1/web/google/disconnect",
  "POST /v1/web/google/books",
  "GET /v1/web/tenant/export",
  "GET /v1/web/chat/threads",
  "POST /v1/web/chat/threads/removal",
  "POST /v1/web/chat/threads/removal/decision",
  "POST /v1/web/chat/threads/remove",
  "GET /v1/web/team/characters",
  "POST /v1/web/team/characters",
  "POST /v1/web/team/characters/delete",
]);

/// How long a web request may wait for its answer's headers before it is cut off as a network error. The web requests
/// run one at a time (see `send`), so this is also the longest one can hold the others. Thirty seconds is longer than the
/// API's slowest web route; a body that is still arriving after the headers no longer holds the queue.
export const WEB_HEADERS_DEADLINE_MS = 30_000;

/// The chat send's own deadline. The API waits for the model before it answers (its provider timeout is ten minutes), so a
/// reply that takes a minute is a supported answer, not a stuck request; eleven minutes leaves the provider's own limit
/// room to answer first.
export const WEB_CHAT_DEADLINE_MS = 11 * 60_000;

/// How much longer a request whose caller has already been told "network" keeps its fetch (and the queue) after its
/// deadline. The first web request after an access cookie expires renews it, which spends the single-use refresh token
/// before the shop call runs; the replacement cookies reach the browser only with the answer's headers. Aborting at the
/// deadline would leave the browser holding a spent token and the person signed out, so the fetch is given this long to
/// land its cookies before it is taken back.
export const WEB_SETTLE_GRACE_MS = 60_000;

/// The real client. Admin routes carry `Authorization: Bearer <operator key>` and send cookies, so a
/// Cloudflare Access session for the API host travels with them. The owner's routes carry neither: the
/// token in the path is their only credential. The join page's routes carry neither too: their credential is the
/// session the page passes in, which the page holds in memory and this client never keeps. The owner's web app's routes
/// carry no token at all: they send this origin's cookies, which hold its session where the page cannot read it, and
/// the app's header, without which the API refuses them (docs/pilot-api.md, "The web app's session").
export function createHttpApi(options: HttpApiOptions): PilotApi {
  const origin = options.origin.replace(/\/+$/, "");
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  /// The end of the line of web requests waiting for their turn (see `send`); it never rejects.
  let webTail: Promise<void> = Promise.resolve();

  /// One request, answered with the response it got plus a cleanup hook that detaches any caller-abort listener once the
  /// response body is consumed; one that never got an answer is ApiError 0 `network`. Every route goes through here, so the
  /// key, the cookies and the body are decided in one place.
  async function send(req: Request): Promise<{ response: Response; finish: () => void }> {
    const headers: Record<string, string> = { accept: "application/json", ...req.headers };
    if (req.web) headers["x-manut-web"] = "1";
    if (req.admin) {
      const key = options.operatorKey();
      // Never let an admin call leave without its key: the gate would refuse it anyway, and a keyless call
      // could only confuse what the console shows.
      if (!key) throw new ApiError(0, "operator_key_missing");
      headers.authorization = `Bearer ${key}`;
    }
    let body: string | undefined;
    if (req.body !== undefined) {
      body = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
      headers["content-type"] ??= "application/json";
    }
    const query = req.query ? `?${new URLSearchParams(req.query).toString()}` : "";
    const init: RequestInit = {
      method: req.method,
      headers,
      // Only the web app's routes send this origin's cookies, and no other route reads one.
      credentials: req.admin ? "include" : req.web ? "same-origin" : "omit",
    };
    if (body !== undefined) init.body = body;
    if (req.noStore) init.cache = "no-store";
    if (req.signal) init.signal = req.signal;

    // The web app's own routes renew an expired access cookie with the refresh cookie, and the server accepts one renewal
    // per refresh token. Two reads started in the same tick would both renew; the refused one would look like a lost
    // sign-in. Each web request therefore starts only once the one before it has its answer's headers, which is when the
    // browser has stored any cookie that answer set, so a later request renews with the newest cookie or none at all.
    let release: () => void = () => {};
    if (req.web && !req.bypassWebQueue) {
      const before = webTail;
      webTail = new Promise<void>((done) => {
        release = done;
      });
      await before;
    }
    // A web request that gets no answer's headers within WEB_HEADERS_DEADLINE_MS is cut off as a network error, so one
    // stuck read can never hold the queue (and every later request, sign-out included) for the whole session. The
    // fetch is aborted and also raced, so the queue is released even where a stand-in fetch ignores its signal.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onCallerAbort: (() => void) | undefined;
    const detachAbort = () => {
      if (onCallerAbort) {
        req.signal?.removeEventListener("abort", onCallerAbort);
        onCallerAbort = undefined;
      }
    };
    // Kept true when headers arrive so aborting the caller's signal still aborts the fetch while the body streams.
    let keepAbort = false;
    // Set when the deadline passed: the caller is told "network" at once, but the queue is released only when the fetch
    // has settled (its cookies stored) or the grace is over (see WEB_SETTLE_GRACE_MS).
    let cutOff: { cut: AbortController; settled: Promise<unknown> } | undefined;
    try {
      if (!req.web) return { response: await doFetch(`${origin}${req.path}${query}`, init), finish: detachAbort };
      const cut = new AbortController();
      if (req.signal) {
        if (req.signal.aborted) cut.abort();
        else {
          onCallerAbort = () => cut.abort();
          req.signal.addEventListener("abort", onCallerAbort, { once: true });
        }
      }
      init.signal = cut.signal;
      const answer = doFetch(`${origin}${req.path}${query}`, init);
      // A late answer to a request that was cut off changes nothing: its rejection is taken here, not left unhandled.
      const settled = answer.then(() => {}, () => {});
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          cutOff = { cut, settled };
          reject(new ApiError(0, "network"));
        }, req.deadlineMs ?? WEB_HEADERS_DEADLINE_MS);
      });
      const response = await Promise.race([answer, deadline]);
      keepAbort = true;
      return { response, finish: detachAbort };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(0, "network");
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (!keepAbort) detachAbort();
      if (cutOff) {
        const { cut, settled } = cutOff;
        let grace: ReturnType<typeof setTimeout> | undefined;
        // The queue waits here, not the caller. Whichever comes first lets it go; a fetch still out after the grace is taken back.
        void Promise.race([settled, new Promise<void>((done) => { grace = setTimeout(done, WEB_SETTLE_GRACE_MS); })]).then(() => {
          clearTimeout(grace);
          cut.abort();
          release();
        });
      } else release();
    }
  }

  async function request<T>(req: Request): Promise<T> {
    const { response, finish } = await send(req);
    try {
      if (!response.ok) throw await errorOf(response, req.signal);
      if (req.empty) return undefined as T;
      try {
        return (await response.json()) as T;
      } catch {
        // A read that is taken back while its body is still on its way fails here, with the status of the answer whose headers had come. It
        // got no answer, as one taken back before its headers did (`send`), and it is not the API sending something that is not JSON.
        throw req.signal?.aborted ? new ApiError(0, "network") : new ApiError(response.status, "bad_response");
      }
    } finally {
      finish();
    }
  }

  const approval = (token: string) => `/v1/pilot/approvals/${encodeURIComponent(token)}`;
  const deletion = (token: string) => `/v1/pilot/deletions/${encodeURIComponent(token)}`;

  return {
    deliverLineWebhook: (connectionId, rawBody, signature) =>
      request<void>({
        method: "POST",
        path: `/v1/inbound/line/${encodeURIComponent(connectionId)}`,
        body: rawBody,
        headers: { "x-line-signature": signature },
        empty: true,
      }),

    getApproval: (token) => request<ApprovalView>({ method: "GET", path: approval(token) }),
    giveConsent: (token) =>
      request<ApprovalView>({ method: "POST", path: `${approval(token)}/consent`, body: { cloudWork: true } }),
    decide: (token, approve) =>
      request<ApprovalView>({ method: "POST", path: `${approval(token)}/decision`, body: { approve } }),

    createShop: (input: NewShop) =>
      request<CreatedShop>({ method: "POST", path: "/v1/admin/pilot/shops", body: input, admin: true }),
    listShops: async () =>
      (await request<{ shops: Shop[] }>({ method: "GET", path: "/v1/admin/pilot/shops", admin: true })).shops,
    listTemplates: async () =>
      (await request<{ templates: ShopTemplate[] }>({ method: "GET", path: "/v1/admin/templates", admin: true })).templates,
    getQuestions: (tenant) =>
      request<ShopQuestions>({ method: "GET", path: "/v1/admin/questions", query: { tenant }, admin: true }),
    answerQuestion: async (input: NewAnswer) =>
      (await request<{ question: ShopQuestion }>({ method: "POST", path: "/v1/admin/questions/answer", body: input,
        admin: true })).question,
    createLineConnection: (input: NewLineConnection) =>
      request<CreatedLineConnection>({
        method: "POST",
        path: "/v1/admin/pilot/line-connections",
        body: input,
        admin: true,
      }),
    getFlags: () => request<FeatureFlags>({ method: "GET", path: "/v1/admin/flags", admin: true }),
    setFlag: async (flag, on) => {
      await request<unknown>({ method: "PUT", path: "/v1/admin/flags", body: { [flag]: on }, admin: true });
      return request<FeatureFlags>({ method: "GET", path: "/v1/admin/flags", admin: true });
    },
    listMessages: async (tenant) =>
      (
        await request<{ messages: InboundMessage[] }>({
          method: "GET",
          path: "/v1/admin/pilot/messages",
          query: { tenant },
          admin: true,
        })
      ).messages,
    proposeReply: (input: NewReply) =>
      request<ProposedReply>({ method: "POST", path: "/v1/admin/pilot/replies", body: input, admin: true }),
    listActions: async (tenant) =>
      (
        await request<{ actions: ReplyAction[] }>({
          method: "GET",
          path: "/v1/admin/pilot/actions",
          query: { tenant },
          admin: true,
        })
      ).actions,
    recordPayment: (input: NewPayment) =>
      request<Payment>({ method: "POST", path: "/v1/admin/pilot/payments", body: input, admin: true }),
    listPayments: async (tenant) =>
      (
        await request<{ payments: Payment[] }>({
          method: "GET",
          path: "/v1/admin/pilot/payments",
          query: { tenant },
          admin: true,
        })
      ).payments,
    exportShop: (tenant) =>
      request<ShopExport>({ method: "GET", path: "/v1/admin/pilot/export", query: { tenant }, admin: true }),
    // A shop that never went live answers 200 with what was deleted; a live one answers 202 with the link for its
    // owner. Both are successes, and the caller tells them apart (`isAwaitingOwner`).
    deleteShop: (input: ShopDeletion) =>
      request<DeletedShop | AwaitingOwner>({
        method: "POST",
        path: "/v1/admin/pilot/deletions",
        body: input,
        admin: true,
      }),

    getDeletion: (token) => request<DeletionView>({ method: "GET", path: deletion(token) }).then(normalizeDeletionView),
    // Never kept by the browser: a link that was stopped must not go on showing from a cache.
    getSharedChat: (key) =>
      request<SharedChatView>({ method: "GET", path: `/v1/public/chats/${encodeURIComponent(key)}`, noStore: true }),
    decideDeletion: (token, approve) =>
      request<DeletionView>({ method: "POST", path: `${deletion(token)}/decision`, body: { approve } }).then(normalizeDeletionView),

    recordSubscriptionPayment: (input: NewSubscriptionPayment) =>
      request<SubscriptionPayment>({
        method: "POST",
        path: "/v1/admin/pilot/subscription-payments",
        body: input,
        admin: true,
      }),
    listSubscriptionPayments: async (tenant) =>
      (
        await request<{ payments: SubscriptionPayment[] }>({
          method: "GET",
          path: "/v1/admin/pilot/subscription-payments",
          query: { tenant },
          admin: true,
        })
      ).payments,
    createSubscriptionCheckout: (tenant) =>
      request<CheckoutLink>({ method: "POST", path: "/v1/admin/pilot/subscription-checkouts", body: { tenant }, admin: true }),
    getGate: () => request<PilotGate>({ method: "GET", path: "/v1/admin/pilot/gate", admin: true }),
    setGateCohort: (tenant, counted) =>
      request<{ tenant: string; counted: boolean }>({ method: "POST", path: "/v1/admin/pilot/gate/cohort", body: { tenant, counted },
        admin: true }),

    // Only what the caller gave goes in the query, so the API's own defaults decide the rest.
    listAudit: (tenant, query = {}) =>
      request<AuditPage>({
        method: "GET",
        path: "/v1/admin/audit",
        query: {
          tenant,
          ...(query.before !== undefined ? { before: query.before } : {}),
          ...(query.limit !== undefined ? { limit: String(query.limit) } : {}),
        },
        admin: true,
      }),

    // What the team knows about a shop. A change sends the tenant and exactly what its route takes, and answers the
    // fact (Forget answers the id of the one it removed); a refusal is an ApiError with the API's code.
    getMemory: (tenant) => request<Memory>({ method: "GET", path: "/v1/admin/memory", query: { tenant }, admin: true }),
    rememberFact: (input) =>
      request<Fact>({ method: "POST", path: "/v1/admin/memory/remember", body: input, admin: true }),
    confirmFact: (input) =>
      request<Fact>({ method: "POST", path: "/v1/admin/memory/confirm", body: input, admin: true }),
    correctFact: (input) =>
      request<Fact>({ method: "POST", path: "/v1/admin/memory/correct", body: input, admin: true }),
    forgetFact: (input) =>
      request<{ id: string }>({ method: "POST", path: "/v1/admin/memory/forget", body: input, admin: true }),

    // The owner's people. A change sends the tenant and exactly what its route takes, built field by field so nothing a caller
    // adds ever travels (a `role` above all), and answers what the API answers; a refusal is an ApiError with the API's code.
    getPeople: (tenant) => request<People>({ method: "GET", path: "/v1/admin/people", query: { tenant }, admin: true }),
    createInvite: (input) =>
      request<CreatedInvite>({
        method: "POST",
        path: "/v1/admin/people/invites",
        body: { tenant: input.tenant, name: input.name, identity: identityBody(input.identity) },
        admin: true,
      }),
    revokeInvite: (input) =>
      request<{ invite: InviteView }>({
        method: "POST",
        path: "/v1/admin/people/invites/revoke",
        body: { tenant: input.tenant, inviteId: input.inviteId },
        admin: true,
      }),
    removeHelper: (input) =>
      request<HelperRemoval>({
        method: "POST",
        path: "/v1/admin/people/remove",
        body: { tenant: input.tenant, helperId: input.helperId },
        admin: true,
      }),
    setAway: (input) =>
      request<{ away: AwayView }>({
        method: "POST",
        path: "/v1/admin/people/away",
        body: { tenant: input.tenant, helperId: input.helperId, until: input.until },
        admin: true,
      }),
    clearAway: (input) =>
      request<{ away: null }>({ method: "POST", path: "/v1/admin/people/away/clear", body: { tenant: input.tenant }, admin: true }),

    // The owner's linked account (docs/several-shops.md): built field by field, like the people changes, so the code is all that
    // names an account and nothing a caller adds ever travels.
    linkOwner: (input) =>
      request<LinkedOwner>({
        method: "POST",
        path: "/v1/admin/shops/owner",
        body: { tenant: input.tenant, code: input.code },
        admin: true,
      }),
    unlinkOwner: (input) =>
      request<UnlinkedOwner>({ method: "POST", path: "/v1/admin/shops/owner/unlink", body: { tenant: input.tenant }, admin: true }),

    // The month goes in the query only when asked for: the API's own current Bangkok month decides otherwise.
    getModelUsage: (tenant, month, options) =>
      request<ModelUsage>({
        method: "GET",
        path: "/v1/admin/model/usage",
        query: { tenant, ...(month !== undefined ? { month } : {}) },
        admin: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      }),
    // Built field by field so `capSatang` is always in the body, null included: the API refuses a body without it,
    // so clearing a cap is said and never implied by leaving it out.
    setModelCap: (input: NewModelCap) =>
      request<ModelCap>({
        method: "PUT",
        path: "/v1/admin/model/cap",
        body: { tenant: input.tenant, capSatang: input.capSatang },
        admin: true,
      }),
    // No query: the list is always the API's own current Bangkok month, across all shops.
    getModelAlerts: () => request<ModelAlerts>({ method: "GET", path: "/v1/admin/model/alerts", admin: true }),

    // The shop's vault. Each change is built field by field, as its route takes exactly these fields, so nothing a caller adds
    // ever travels: no password, no credential, and no role. A list answers the array its route wraps. The one answer that
    // holds a credential is passed on whole, and its request asks the browser to keep no copy.
    listSignIns: async (tenant) =>
      (await request<{ signIns: SignIn[] }>({ method: "GET", path: "/v1/admin/vault/sign-ins", query: { tenant }, admin: true }))
        .signIns,
    setSignInMembers: async (input: NewSignInMembers) =>
      (await request<{ signIn: SignIn }>({
        method: "POST",
        path: "/v1/admin/vault/sign-ins/members",
        body: { tenant: input.tenant, signInId: input.signInId, members: [...input.members] },
        admin: true,
      })).signIn,
    removeSignIn: (input) =>
      request<SignInRemoval>({
        method: "POST",
        path: "/v1/admin/vault/sign-ins/remove",
        body: { tenant: input.tenant, signInId: input.signInId },
        admin: true,
      }),
    listOutposts: async (tenant) =>
      (await request<{ outposts: Outpost[] }>({ method: "GET", path: "/v1/admin/outposts", query: { tenant }, admin: true }))
        .outposts,
    removeOutpost: (input) =>
      request<OutpostRemoval>({
        method: "POST",
        path: "/v1/admin/outposts/remove",
        body: { tenant: input.tenant, outpostId: input.outpostId },
        admin: true,
      }),
    replaceOutpostCredential: (input) =>
      request<OutpostCredential>({
        method: "POST",
        path: "/v1/admin/outposts/credential",
        body: { tenant: input.tenant, outpostId: input.outpostId },
        admin: true,
        noStore: true,
      }),

    // The shop's routines. A change is built field by field, as its route takes exactly these fields, so nothing a caller adds
    // ever travels. A make, a pause or a resume answers the routine as it now stands, and a team change answers the team, each
    // unwrapped from its route's object; a removal answers the id it removed.
    getRoutines: (tenant, options) =>
      request<RoutinesView>({
        method: "GET",
        path: "/v1/admin/routines",
        query: { tenant },
        admin: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      }),
    // A new routine goes with the fields its route takes. Each optional one goes only when the caller gave it, so the API's own
    // defaults decide the rest, and the trigger is built from its kind's own fields (`triggerBody`).
    createRoutine: async (input: NewRoutine) =>
      (await request<{ routine: Routine }>({
        method: "POST",
        path: "/v1/admin/routines",
        body: {
          tenant: input.tenant,
          name: input.name,
          action: input.action,
          trigger: triggerBody(input.trigger),
          ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
          ...(input.asksFirst !== undefined ? { asksFirst: input.asksFirst } : {}),
          ...(input.member !== undefined ? { member: input.member } : {}),
        },
        admin: true,
      })).routine,
    pauseRoutine: async (input) =>
      (await request<{ routine: Routine }>({
        method: "POST",
        path: "/v1/admin/routines/pause",
        body: { tenant: input.tenant, routineId: input.routineId },
        admin: true,
      })).routine,
    resumeRoutine: async (input) =>
      (await request<{ routine: Routine }>({
        method: "POST",
        path: "/v1/admin/routines/resume",
        body: { tenant: input.tenant, routineId: input.routineId },
        admin: true,
      })).routine,
    removeRoutine: (input) =>
      request<RoutineRemoval>({
        method: "POST",
        path: "/v1/admin/routines/remove",
        body: { tenant: input.tenant, routineId: input.routineId },
        admin: true,
      }),
    pauseTeam: async (input) =>
      (await request<{ team: Team }>({ method: "POST", path: "/v1/admin/team/pause", body: { tenant: input.tenant }, admin: true })).team,
    resumeTeam: async (input) =>
      (await request<{ team: Team }>({ method: "POST", path: "/v1/admin/team/resume", body: { tenant: input.tenant }, admin: true })).team,

    // Only what the caller gave goes in the query, so the API's own defaults decide the rest.
    listWorkerJobs: (tenant, query = {}) =>
      request<WorkerJobsPage>({
        method: "GET",
        path: "/v1/admin/workers/drafts",
        query: {
          tenant,
          ...(query.before !== undefined ? { before: query.before } : {}),
          ...(query.limit !== undefined ? { limit: String(query.limit) } : {}),
        },
        admin: true,
      }),

    // The join page's routes. Each body is built field by field, as the API takes exactly these fields, and the invite
    // token goes in one place only: the accept's body. No path or query ever carries a token or an address.
    requestEmailCode: (email) =>
      request<EmailCodeSent>({ method: "POST", path: "/v1/auth/email/code", body: { email } }),
    exchangeEmailCode: (input) =>
      request<EmailSignIn>({
        method: "POST",
        path: "/v1/auth/exchange",
        body: { provider: "email", email: input.email, code: input.code, deviceId: input.deviceId },
      }),
    // A refusal of the invite (used, expired, revoked, unknown, another account) is an answer the page shows, so it
    // resolves whatever its status; only an answer that is not one of these is an error.
    acceptInvite: async (input) => {
      const { response, finish } = await send({
        method: "POST",
        path: "/v1/people/accept",
        body: { token: input.inviteToken },
        headers: { authorization: `Bearer ${input.accessToken}` },
      });
      let parsed: unknown;
      try {
        try {
          parsed = await response.json();
        } catch {
          parsed = undefined;
        }
      } finally {
        finish();
      }
      const answer = joinAnswerOf(parsed);
      if (answer) return answer;
      if (response.ok || (isRecord(parsed) && typeof parsed.answer === "string")) {
        throw new ApiError(response.status, "bad_response");
      }
      throw errorFrom(response, parsed);
    },
    endShopSession: async (accessToken) => {
      await request<unknown>({
        method: "POST",
        path: "/v1/shops/session/end",
        body: {},
        headers: { authorization: `Bearer ${accessToken}` },
      });
    },
    signOut: async (accessToken) => {
      await request<unknown>({ method: "DELETE", path: "/v1/auth/session", headers: { authorization: `Bearer ${accessToken}` } });
    },

    // The owner's web app. Each body is built field by field, as each route takes exactly these fields, and nothing here
    // ever holds a token: the session is in the browser's cookies, which the page cannot read.
    webSignIn: async (input) => {
      await request<unknown>({ method: "POST", path: "/v1/web/sign-in", body: { email: input.email, code: input.code }, web: true });
    },
    // Signed out is an answer, with whether signing in by email is on at all; anything else that is not a list is an error.
    webShops: async (): Promise<WebSession> => {
      const { response, finish } = await send({ method: "POST", path: "/v1/web/shops", body: {}, web: true });
      let parsed: unknown;
      try {
        try {
          parsed = await response.json();
        } catch {
          parsed = undefined;
        }
      } finally {
        finish();
      }
      if (response.ok && isRecord(parsed) && Array.isArray(parsed.shops)) return { signedIn: true, shops: webShopsOf(parsed) };
      if (response.status === 401 && isRecord(parsed) && parsed.error === "signed_out") {
        return { signedIn: false, emailSignIn: parsed.emailSignIn !== false };
      }
      throw response.ok ? new ApiError(response.status, "bad_response") : errorFrom(response, parsed);
    },
    webApprovals: (shop, state) =>
      answerOf(send({ method: "GET", path: "/v1/web/approvals", query: { shop, state }, web: true })),
    webDecide: (input) =>
      answerOf(send({
        method: "POST",
        path: `/v1/web/approvals/${encodeURIComponent(input.requestId)}/decision`,
        body: { shop: input.shop, optionId: input.optionId, seenRevision: input.seenRevision },
        web: true,
      })),
    webPassOn: (input) =>
      answerOf(send({
        method: "POST",
        path: `/v1/web/approvals/${encodeURIComponent(input.requestId)}/pass-on`,
        body: { shop: input.shop, note: input.note },
        web: true,
      })),
    webCompanion: (shop) => answerOf(send({ method: "GET", path: "/v1/web/chat/companion", query: { shop }, web: true })),
    webChatThread: (shop, id, page) =>
      answerOf(send({
        method: "GET",
        path: `/v1/web/chat/threads/${encodeURIComponent(id)}`,
        // Only the keys the route allows, each once; the route refuses any other.
        query: {
          shop,
          ...(page?.before === undefined ? {} : { before: page.before }),
          ...(page?.limit === undefined ? {} : { limit: String(page.limit) }),
        },
        web: true,
      })),
    webCompanionSend: (input) =>
      answerOf(send({ method: "POST", path: "/v1/web/chat/messages", web: true, deadlineMs: WEB_CHAT_DEADLINE_MS,
        // Exactly the keys the route allows: a file or characterId only when set.
        body: {
          shop: input.shop,
          text: input.text,
          thread: "companion",
          ...(input.file ? { file: { name: input.file.name, text: input.file.text } } : {}),
          ...(input.characterId ? { characterId: input.characterId } : {}),
        } })),
    webChatSendStream: async (input, callbacks) => {
      const requestId = WEB_REQUEST_ID_RE.test(callbacks.requestId) ? callbacks.requestId : createWebRequestId();
      const { response, finish } = await send({
        method: "POST",
        path: "/v1/web/chat/messages",
        web: true,
        deadlineMs: WEB_CHAT_DEADLINE_MS,
        headers: {
          accept: WEB_STREAM_ACCEPT_HEADER,
          [WEB_REQUEST_ID_HEADER]: requestId,
        },
        ...(callbacks.signal ? { signal: callbacks.signal } : {}),
        // Zero new body keys and zero query params: old servers ignore Accept and X-Manut-Request-Id and answer 200 JSON.
        body: {
          shop: input.shop,
          text: input.text,
          thread: input.thread,
          ...(input.file ? { file: { name: input.file.name, text: input.file.text } } : {}),
          ...(input.characterId ? { characterId: input.characterId } : {}),
        },
      });
      try {
        if (isWebNdjsonResponse(response)) {
          return await consumeWebNdjsonResponse(response, callbacks);
        }
        const headers: Headers | undefined = response.headers;
        const retryAfter = retryAfterHeaderSeconds(headers?.get?.("retry-after") ?? null);
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          if (callbacks.signal?.aborted) return { kind: "stream_aborted" };
          throw new ApiError(response.status, "bad_response");
        }
        return {
          kind: "json",
          status: response.status,
          body,
          ...(retryAfter !== undefined ? { retryAfter } : {}),
        };
      } finally {
        finish();
      }
    },
    webChatStop: (input) => {
      if (!WEB_REQUEST_ID_RE.test(input.requestId)) {
        return Promise.resolve({ status: 400, body: { error: "invalid_request" } });
      }
      return answerOf(
        send({
          method: "POST",
          path: "/v1/web/chat/stop",
          web: true,
          bypassWebQueue: true,
          body: { shop: input.shop, requestId: input.requestId },
        }),
      );
    },
    webChatPin: (input) =>
      answerOf(send({ method: "POST", path: "/v1/web/chat/threads/pin", body: { shop: input.shop, id: input.id, pinned: input.pinned }, web: true })),
    webFeed: (shop, page) =>
      answerOf(send({ method: "GET", path: "/v1/web/feed", query: { shop, ...(page?.before === undefined ? {} : { before: page.before }) }, web: true })),
    webSearch: (input, options) =>
      answerOf(
        send({
          method: "POST",
          path: "/v1/web/search",
          // Search words always travel in the JSON body and never in a URL query string because request logs keep URLs.
          body: {
            shop: input.shop,
            q: input.q,
            ...(input.scope === undefined ? {} : { scope: input.scope }),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          },
          web: true,
          noStore: true,
          ...(options?.signal ? { signal: options.signal } : {}),
        }),
        options?.signal,
      ),
    webSignOut: async () => {
      await request<unknown>({ method: "POST", path: "/v1/web/sign-out", body: {}, web: true });
    },
    webChatByLink: (shop, thread, before) =>
      answerOf(send({ method: "GET", path: "/v1/web/chat/link", query: before === undefined ? { shop, thread } : { shop, thread, before }, web: true })),
    // A receipt is private, so the browser is told not to keep a copy of it either.
    webReceipt: (token) => answerOf(send({ method: "GET", path: "/v1/web/receipt", query: { token }, web: true, noStore: true })),
    webNotify: (shop) => answerOf(send({ method: "GET", path: "/v1/web/notify", query: { shop }, web: true })),
    webNotifyPrefs: (shop, on) => answerOf(send({ method: "PUT", path: "/v1/web/notify/prefs", body: { shop, on }, web: true })),
    webNotifyDevice: (shop, web) =>
      answerOf(send({ method: "POST", path: "/v1/web/notify/device",
        body: { shop, web: web === null ? null : { endpoint: web.endpoint, p256dh: web.p256dh, auth: web.auth } }, web: true })),
    // A route outside `WEB_SHOP_ROUTES` is never sent, even if a caller got past the type. The shop goes in the query of a read and
    // in the body of a change, where the API takes it; a field of the caller's own named `shop` cannot replace it.
    webShop: (call) => {
      if (!WEB_SHOP_ROUTES.has(call.route)) throw new ApiError(0, "route_not_allowed");
      const [method, path] = call.route.split(" ") as ["GET" | "POST", string];
      return answerOf(
        method === "GET"
          ? // The export holds customers' words, so the browser is told not to keep a copy of it either (item 344b).
            send({ method, path, query: { shop: call.shop }, web: true, ...(call.route === "GET /v1/web/tenant/export" ? { noStore: true } : {}) })
          : send({ method, path, body: { ...call.fields, shop: call.shop }, web: true }),
      );
    },
    // Exactly `{ owned }`, each entry exactly `{ shop, name }`: the API refuses anything more, and nothing else is copied in.
    webAccountDeletion: (owned) =>
      answerOf(send({ method: "POST", path: "/v1/web/account/deletion", body: { owned: owned.map(({ shop, name }) => ({ shop, name })) }, web: true })),

    getOwnerLine: () => request<OwnerLineStatus>({ method: "GET", path: "/v1/admin/pilot/owner-line", admin: true }),
    setOwnerLineAccount: (input: NewOwnerLineAccount) =>
      request<OwnerLineAccount>({ method: "POST", path: "/v1/admin/pilot/owner-line/account", body: input, admin: true }),
    createOwnerLinkCode: (tenant) =>
      request<OwnerLinkCode>({ method: "POST", path: "/v1/admin/pilot/owner-line/link-codes", body: { tenant }, admin: true }),
    unlinkOwnerLine: (tenant) =>
      request<{ unlinked: boolean }>({ method: "POST", path: "/v1/admin/pilot/owner-line/unlink", body: { tenant },
        admin: true }),
    retryOwnerCard: async (tenant, actionId, options) =>
      (
        await request<{ ownerCard: OwnerCard }>({
          method: "POST",
          path: "/v1/admin/pilot/owner-line/cards",
          body: { tenant, actionId },
          admin: true,
          ...(options?.signal ? { signal: options.signal } : {}),
        })
      ).ownerCard,
    deliverOwnerLineWebhook: (rawBody, signature) =>
      request<void>({
        method: "POST",
        path: "/v1/inbound/owner-line",
        body: rawBody,
        headers: { "x-line-signature": signature },
        empty: true,
      }),
  };
}

/// A web route's answer with its JSON body, whatever its status: the app reads it field by field. An answer that is not
/// JSON is the API failing (`bad_response`), except when the caller aborted while reading the body (`network`).
async function answerOf(sent: Promise<{ response: Response; finish: () => void }>, signal?: AbortSignal): Promise<WebAnswer> {
  const { response, finish } = await sent;
  try {
    const headers: Headers | undefined = response.headers;
    const retryAfter = retryAfterHeaderSeconds(headers?.get?.("retry-after") ?? null);
    return {
      status: response.status,
      body: (await response.json()) as unknown,
      ...(retryAfter !== undefined ? { retryAfter } : {}),
    };
  } catch {
    throw signal?.aborted ? new ApiError(0, "network") : new ApiError(response.status, "bad_response");
  } finally {
    finish();
  }
}

/// The shops of a `POST /v1/web/shops` answer, read field by field: an entry this build cannot read (a role it does not
/// know above all) is left out, since nothing here could act for it, and nothing else an entry held is kept.
function webShopsOf(body: unknown): WebShop[] {
  const entries = isRecord(body) && Array.isArray(body.shops) ? body.shops : [];
  const seen = new Set<string>();
  const shops: WebShop[] = [];
  for (const entry of entries) {
    if (!isRecord(entry) || !isText(entry.id) || !entry.id || seen.has(entry.id) || !isText(entry.name) ||
        !isText(entry.ownerName) || (entry.role !== "owner" && entry.role !== "helper") || typeof entry.ready !== "boolean") {
      continue;
    }
    seen.add(entry.id);
    shops.push({ id: entry.id, name: entry.name, ownerName: entry.ownerName, role: entry.role,
      you: isText(entry.you) && entry.you ? entry.you : null, ready: entry.ready });
  }
  return shops;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/// An accept's answer, read field by field so the page only ever shows what the contract says each answer carries, or
/// null when the body is not one of them. A `wrong_account` keeps only the shop and the kind of account: anything else the
/// body held, an invited address above all, is dropped, so it can never reach the screen.
function joinAnswerOf(body: unknown): JoinAnswer | null {
  if (!isRecord(body)) return null;
  switch (body.answer) {
    case "joined": {
      const { shop, helper, session } = body;
      if (!isRecord(shop) || !isText(shop.id) || !isText(shop.name) || !isText(shop.ownerName)) return null;
      if (!isRecord(helper) || !isText(helper.id) || !isText(helper.name)) return null;
      if (!isRecord(session) || !isText(session.accessToken) || !isText(session.expiresAt)) return null;
      return {
        answer: "joined",
        shop: { id: shop.id, name: shop.name, ownerName: shop.ownerName },
        helper: { id: helper.id, name: helper.name },
        session: { accessToken: session.accessToken, expiresAt: session.expiresAt },
      };
    }
    case "wrong_account": {
      const { shop, invitedOn } = body;
      if (!isRecord(shop) || !isText(shop.name) || !isText(shop.ownerName)) return null;
      if (invitedOn !== "line" && invitedOn !== "email") return null;
      return { answer: "wrong_account", shop: { name: shop.name, ownerName: shop.ownerName }, invitedOn };
    }
    case "already_used":
    case "helper_limit":
    case "expired":
    case "revoked":
    case "unknown":
      return { answer: body.answer };
    default:
      return null;
  }
}

/// An identity with only the fields its kind has, so nothing else can ride along into an invite.
function identityBody(identity: Identity): Identity {
  return identity.kind === "line" ? { kind: "line", id: identity.id } : { kind: "email", address: identity.address };
}

/// The error of an answer that was not OK. A read that was taken back while that answer's body was still on its way got no answer, as one
/// taken back before its headers came (`send`) and as `request` says of a good answer's body: the status of the headers that had come
/// is not the API's word on the read, and a 401 or 403 read off them would be taken for the operator key being refused. A body that
/// arrived whole keeps its status and its code, whether or not the read was taken back after.
async function errorOf(response: Response, signal?: AbortSignal): Promise<ApiError> {
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    if (signal?.aborted) return new ApiError(0, "network");
    parsed = undefined;
  }
  return errorFrom(response, parsed);
}

/// Whole seconds, as a wait is given: a whole number from 0, in the body as a number or in a header as digits.
function wholeSeconds(value: unknown): number | undefined {
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

/// Everything the contract puts in an error answer is kept: the settled page on a second decision, what a partial
/// wipe left, when and by whom a deleted shop was deleted, the setting a `not_configured` answer names, how long to wait
/// before another sign-in code (the body's `retryAfter`, else the `retry-after` header) and how many tries a code has
/// left. Fields of the wrong type are dropped, not guessed.
function errorFrom(response: Response, parsed: unknown): ApiError {
  const record = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const retryAfter = wholeSeconds(record.retryAfter) ?? wholeSeconds(response.headers.get("retry-after"));
  const triesLeft = wholeSeconds(record.triesLeft);
  const code = typeof record.error === "string" && record.error ? record.error : `http_${response.status}`;
  const view = isApprovalView(record.view) ? record.view : undefined;
  const failed = Array.isArray(record.failed) && record.failed.every((part) => typeof part === "string")
    ? (record.failed)
    : undefined;
  const deletionRequestedBy = deletionRequesterOf(record.requestedBy);
  const deletionLifetimeHours = deletionLifetimeOf(record.lifetimeHours);
  return new ApiError(response.status, code, view, {
    ...(isDeletionView(record.view) ? { deletionView: normalizeDeletionView(record.view) } : {}),
    ...(deletionRequestedBy ? { deletionRequestedBy } : {}),
    ...(deletionLifetimeHours !== undefined ? { deletionLifetimeHours } : {}),
    ...(failed ? { failed } : {}),
    ...(typeof record.deletedAt === "string" ? { deletedAt: record.deletedAt } : {}),
    ...(typeof record.deletedBy === "string" || record.deletedBy === null ? { deletedBy: record.deletedBy } : {}),
    ...(typeof record.setting === "string" && record.setting ? { setting: record.setting } : {}),
    ...(retryAfter !== undefined ? { retryAfter } : {}),
    ...(triesLeft !== undefined ? { triesLeft } : {}),
    ...(typeof record.feature === "string" && record.feature ? { feature: record.feature } : {}),
    ...(typeof record.stripeCode === "string" && record.stripeCode ? { stripeCode: record.stripeCode } : {}),
  });
}

function isApprovalView(value: unknown): value is ApprovalView {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.state === "string" && typeof v.replyText === "string" && typeof v.shopName === "string";
}

function deletionRequesterOf(value: unknown): DeletionRequester | undefined {
  return value === "owner" || value === "operator" ? value : undefined;
}

function deletionLifetimeOf(value: unknown): DeletionLifetimeHours | undefined {
  return value === 1 || value === 24 ? value : undefined;
}

function normalizeDeletionView(view: DeletionView): DeletionView {
  const requestedBy = deletionRequesterOf(view.requestedBy);
  const lifetimeHours = deletionLifetimeOf(view.lifetimeHours);
  const { requestedBy: _requestedBy, lifetimeHours: _lifetimeHours, ...rest } = view;
  return {
    ...rest,
    ...(requestedBy ? { requestedBy } : {}),
    ...(lifetimeHours !== undefined ? { lifetimeHours } : {}),
  };
}

function isDeletionView(value: unknown): value is DeletionView {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.state === "string" && typeof v.shopName === "string" && typeof v.goes === "object" &&
    v.goes !== null;
}
