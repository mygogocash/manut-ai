// One cloud client for the owner's web app at `/app/` and the iPhone app (item 341c, docs/decisions/341c-phone-signin.md):
// typed calls for the web app's routes (docs/pilot-api.md, "The web app's session"), over a transport each platform gives.
// The web's transport is the browser's own fetch, on the API's origin, with its cookies and the app's header; the phone's
// is the `manut-api` plugin (apps/phone/src/api.ts), which keeps the cookies in the Keychain. Neither hands the page a
// token or a cookie, and this client never asks for one: it reads a status and a JSON body, and reads that body field by
// field, so nothing an answer carries beyond the contract (a token above all) reaches a caller. The one exception is the
// approvals' two calls (`approvals`, `decide`) and the workspace's reads (`threads`, `thread`, `companion`,
// `companionSend`, `feed`, item 341e): their answers are passed on whole, as `CloudAnswer`, because every answer to them is
// one to show; a caller reads what it needs from that body field by field (asks.ts, companion.ts, reads.ts) and never
// renders it unread. The chat links' calls (item 331f) are read field by field here, since one answer carries a link's address,
// which is shown once and must never be passed on unread.
//
// Answers and refusals are typed the same on both platforms. Item 341c moved `/app/`'s sign-in, sign-out and list of
// workspaces onto it; later items move the rest of `/app/`'s calls, and add the other `/v1/web/*` routes as they need them.

import { isWorkspaceId } from "../prefsSchema";
import {
  consumeChatNdjsonResponse,
  generateRequestId,
  isNdjsonResponse,
  parseRetryAfterHeader,
  REQUEST_ID_HEADER,
  REQUEST_ID_RE,
  STREAM_ACCEPT_HEADER,
  type ChatSendStreamOutcome,
  type ChatStopResult,
  type ChatStreamCallbacks,
} from "./chatStream";

/** The methods the web app's routes take. The phone's plugin sends no others. */
export type CloudMethod = "GET" | "POST" | "PUT";

/** One request as the client hands it to a transport: a path under `/v1/web/`, or the sign-in's one open route
 *  (`POST /v1/auth/email/code`); a query only on a GET; a body sent as JSON. Never a host, a header or a credential. */
export interface CloudRequest {
  readonly method: CloudMethod;
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  /** Optional abort signal so a cancelled search stops waiting on an in-flight browser fetch. */
  readonly signal?: AbortSignal;
  /** Requests `cache: "no-store"` on browser fetch when the response carries private search results. */
  readonly noStore?: boolean;
}

/** A transport's answer: a status with its body read as JSON (whatever the status), or why there is none. `offline` is
 *  no network or no reply; `too_large` is an answer over the phone's 16 MiB cap; `failed` is everything else, an answer
 *  that is not JSON included. `retryAfter` is the `retry-after` header's whole seconds where the transport can read
 *  headers (the web's; the plugin hands the page none). */
export type CloudReply =
  | { readonly status: number; readonly body: unknown; readonly retryAfter?: number }
  | { readonly error: "offline" | "failed" | "too_large" };

/** Content-negotiated streaming request handed to a streaming-capable transport (`webTransport`). */
export interface CloudStreamRequest {
  readonly path: "/v1/web/chat/messages";
  readonly body: unknown;
  readonly requestId: string;
  readonly signal?: AbortSignal;
  readonly onStart?: ChatStreamCallbacks["onStart"];
  readonly onDelta?: ChatStreamCallbacks["onDelta"];
  readonly onDone?: ChatStreamCallbacks["onDone"];
  readonly onErrorFrame?: ChatStreamCallbacks["onErrorFrame"];
}

export type CloudStreamReply =
  | ChatSendStreamOutcome
  | { readonly error: "offline" | "failed" | "too_large" };

/** What a platform gives the client. */
export interface CloudTransport {
  send(request: CloudRequest): Promise<CloudReply>;
  /** Optional NDJSON streaming transport (`webTransport`); absent on buffered-only transports such as native iOS `phoneTransport`. */
  sendStream?(request: CloudStreamRequest): Promise<CloudStreamReply>;
  /** Forgets this device's session once the server's sign-out has answered. The web's cookies are cleared by that answer
   *  itself, so the web's resolves true at once; the phone's empties the plugin's jar. False when it could not. */
  forget(): Promise<boolean>;
  /** Whether this device may hold a session, asked before reading the workspaces so a phone that never signed in sends
   *  nothing. False means certainly signed out. The web cannot know (its cookies are not the page's to read), so it has
   *  none, and the client asks the API. */
  mayHaveSession?(): Promise<boolean>;
}

/** Why a call came to nothing: no network, no usable answer, or the API's own refusal with what the contract puts in it. */
export type CloudRefusal =
  | { readonly kind: "offline" }
  /** `sessionEnded` is set by a sign-out the server did end but whose device-side forgetting failed; `tooLarge` is set when
   *  the phone's transport cancelled an answer above its 16 MiB response cap. */
  | { readonly kind: "failed"; readonly sessionEnded?: true; readonly tooLarge?: true }
  | {
      readonly kind: "refused";
      readonly status: number;
      /** The API's `error`, or `http_<status>` when the body names none. */
      readonly code: string;
      /** A wrong code's tries left; at 0 the code has ended. */
      readonly triesLeft?: number;
      /** Whole seconds before asking again (`too_many_codes`, `rate_limited`). */
      readonly retryAfter?: number;
      /** The link an earlier yes to the same share ask made (`already_decided` on `chatLinkDecide`, item 331f): a link
       *  exists, though its address cannot be shown again, so the person can stop it and share again. */
      readonly linkId?: string;
    };

export type CloudResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: CloudRefusal };

/** A code on its way: how long it works and how long before another may be asked for, in seconds. */
export interface CodeSent {
  readonly expiresIn: number;
  readonly resendIn: number;
}

/** One workspace the signed-in person is in, as `POST /v1/web/shops` names it: its owner, the person's role there, the id
 *  their decisions there name, and whether a session for it is ready. Called a workspace on every screen. */
export interface CloudWorkspace {
  readonly id: string;
  readonly name: string;
  readonly ownerName: string;
  readonly role: "owner" | "helper";
  readonly you: string | null;
  readonly ready: boolean;
}

/** Who the device's session is: signed in, with their workspaces; or signed out, with whether signing in by email is on. */
export type CloudSession =
  | { readonly signedIn: true; readonly workspaces: readonly CloudWorkspace[] }
  | { readonly signedIn: false; readonly emailSignIn: boolean; readonly jarCleanupFailed?: true };

/** A web route's answer passed on as it came, for the routes whose every answer is one to show (the approvals). This is
 *  the one place the client does not read field by field: `body` keeps any extra property the API sent, so a caller reads
 *  only the fields it names. */
export interface CloudAnswer {
  readonly status: number;
  readonly body: unknown;
  /** Whole seconds from a `retry-after` response header when the transport provides it. */
  readonly retryAfter?: number;
  /** True when a 200 account deletion confirmed server-side erasure but this device's Keychain jar could not be cleared yet. */
  readonly jarCleanupFailed?: true;
}

/** The exact shop-scoped `/v1/web/*` control routes the shared cloud client may call (items 344a, 344b, 344d).
 *  Anything outside this set is refused before leaving the device. */
export const CLOUD_SHOP_ROUTES = [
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
] as const;

export type CloudShopRoute = (typeof CLOUD_SHOP_ROUTES)[number];
const ALLOWED_SHOP_ROUTES: ReadonlySet<string> = new Set(CLOUD_SHOP_ROUTES);
/** One open chat link as `GET /v1/web/chat-links` lists it, times in milliseconds. The address is never listed: it is shown
 *  once, when the link is made. */
export interface CloudChatLink {
  readonly id: string;
  readonly thread: string;
  readonly title: string;
  readonly includeDetails: boolean;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly opens: number;
  readonly messages: number;
}

/** Whether making a link is open now: on, switched off by the operator, or with no web address for links. */
export type CloudChatPublishing = "on" | "feature_disabled" | "web_origin_not_configured";

/** The server-held ask to share one conversation (item 331f, `POST /v1/web/chat-links/ask`): everything its yes allows, for the
 *  phone to show before the person answers, and the id and revision the answer names. Times in milliseconds. */
export interface CloudShareAsk {
  readonly id: string;
  readonly revision: number;
  /** When the ask stops taking an answer. */
  readonly expiresAt: number;
  readonly thread: string;
  /** The title the link will show (with amounts and people hidden unless details are included). */
  readonly title: string;
  /** How many messages the conversation holds now; the link copies at most `copiesNewest` of the newest. */
  readonly messages: number;
  readonly copiesNewest: number;
  readonly includeDetails: boolean;
  /** How long the link opens once made. */
  readonly linkLastsMs: number;
}

/** What settling a share ask did: a yes made `link`, whose `url` is shown this once; a no made nothing. */
export type CloudShareDecision =
  | { readonly shared: true; readonly link: CloudChatLink; readonly url: string }
  | { readonly shared: false };

export interface CloudClient {
  /** `POST /v1/auth/email/code` with exactly `{ email }`. Refusals: 429 `too_many_codes` (with `retryAfter`), 429
   *  `rate_limited`, 400 `invalid_request`, 400 `email_not_configured`. */
  requestCode(email: string): Promise<CloudResult<CodeSent>>;
  /** `POST /v1/web/sign-in` with exactly `{ email, code }`. Refusals: 401 `wrong_code` (with `triesLeft`), 401
   *  `code_ended`, 400 `invalid_request`, 400 `email_not_configured`, 429 `rate_limited`. */
  signIn(email: string, code: string): Promise<CloudResult<true>>;
  /** `POST /v1/web/shops` with `{}`. Signed out (401 `signed_out`) is an answer, not a refusal. */
  workspaces(): Promise<CloudResult<CloudSession>>;
  /** `POST /v1/web/sign-out` with `{}`, then the transport forgets the device's session. Nothing is forgotten when the API
   *  could not be reached: the person is told, and stays signed in, as on the web. */
  signOut(): Promise<CloudResult<true>>;
  /** True only when the transport says its jar holds no session. */
  jarEmpty(): Promise<boolean>;
  /** Asks the transport again to forget a session the server already ended but this device could not forget (a sign-out
   *  whose `forget` failed). True when nothing is left to forget or it now has; false when it still could not. It is
   *  asked before a new sign-in and never after one, so it cannot forget a session the person has just made. */
  retryForget(): Promise<boolean>;
  /** `GET /v1/web/approvals?shop=&state=`: any answer with a JSON body, as it came. */
  approvals(workspace: string, state: "open" | "recent"): Promise<CloudResult<CloudAnswer>>;
  /** `POST /v1/web/approvals/{requestId}/decision` with exactly `{ shop, optionId, seenRevision }`: as `approvals`. */
  decide(input: { workspace: string; requestId: string; optionId: string; seenRevision: number }): Promise<CloudResult<CloudAnswer>>;
  /** `POST /v1/web/approvals/{requestId}/pass-on` with exactly `{ shop, note }`: a helper hands an owner-only request on with a note, deciding nothing. */
  passOn(input: { workspace: string; requestId: string; note: string }): Promise<CloudResult<CloudAnswer>>;
  /** `GET /v1/web/chat/threads?shop=` (owner only): the workspace's conversations, as `approvals`. Item 341e. */
  threads(workspace: string): Promise<CloudResult<CloudAnswer>>;
  /** `GET /v1/web/chat/threads/{id}?shop=[&before=&limit=]` (owner only): a page of one conversation, as `approvals`. */
  thread(workspace: string, id: string, page?: { before?: string; limit?: number }): Promise<CloudResult<CloudAnswer>>;
  /** `GET /v1/web/chat/companion?shop=` (owner only): the lifelong conversation's segments, as `approvals`. */
  companion(workspace: string): Promise<CloudResult<CloudAnswer>>;
  /** True when the underlying transport supports incremental NDJSON streaming (`webTransport`). */
  readonly canStream: boolean;
  /** `POST /v1/web/chat/messages` with `{ shop, thread: "companion", text }`, optional text `file`, and optional `characterId` (owner only), as `approvals`. */
  companionSend(workspace: string, text: string, file?: { name: string; text: string }, characterId?: string): Promise<CloudResult<CloudAnswer>>;
  /** Content-negotiated streaming send to the companion (`Accept: application/x-ndjson, application/json`, `X-Manut-Request-Id`). */
  companionSendStream(
    input: { workspace: string; text: string; file?: { name: string; text: string }; characterId?: string },
    callbacks: ChatStreamCallbacks,
  ): Promise<CloudResult<ChatSendStreamOutcome>>;
  /** `POST /v1/web/chat/messages` with exactly `{ shop, thread, text }` (owner only), the reply to a task chat (item 341g), as `approvals`. */
  chatSend(workspace: string, thread: string, text: string): Promise<CloudResult<CloudAnswer>>;
  /** Content-negotiated streaming reply to a cloud task chat (`Accept: application/x-ndjson, application/json`, `X-Manut-Request-Id`). */
  chatSendStream(
    input: { workspace: string; thread: string; text: string },
    callbacks: ChatStreamCallbacks,
  ): Promise<CloudResult<ChatSendStreamOutcome>>;
  /** `POST /v1/web/chat/stop` with `{ shop, requestId }`: stops an active streamed chat turn. */
  stopChatTurn(workspace: string, requestId: string): Promise<ChatStopResult>;
  /** `GET /v1/web/feed?shop=[&before=]`: Manut's updates (item 333a), a helper's as the owner's switches allow, as `approvals`. */
  feed(workspace: string, before?: string): Promise<CloudResult<CloudAnswer>>;
  /** `POST /v1/web/chat/threads/removal` with `{ shop, id, title }` (owner only): step 1 of removing a chat (item 339b). */
  openChatRemoval(workspace: string, id: string, title: string): Promise<CloudResult<CloudAnswer>>;
  /** `POST /v1/web/chat/threads/removal/decision` with `{ shop, approval, seenRevision, approve }` (owner only): step 2. */
  decideChatRemoval(workspace: string, approval: string, seenRevision: number, approve: boolean): Promise<CloudResult<CloudAnswer>>;
  /** `POST /v1/web/chat/threads/remove` with `{ shop, id, approval }` (owner only): step 3. */
  removeChat(workspace: string, id: string, approval: string): Promise<CloudResult<CloudAnswer>>;
  /** `POST /v1/web/search` with JSON body `{ shop, q, scope?, limit? }` and no URL query parameters (items 348a and 348c). */
  search(
    input: { workspace: string; q: string; scope?: "all" | "approvals" | "chat" | "routines" | "memory"; limit?: number },
    options?: { signal?: AbortSignal },
  ): Promise<CloudResult<CloudAnswer>>;
  /** One allowlisted shop-scoped control call (items 344a, 344b, 344d): `shop` goes in the query on GET and in the body
   *  on POST (never replaced by `fields.shop`). GET retries once on 401 through the refresh gate; POST never retries. */
  webShop(input: { workspace: string; route: CloudShopRoute; fields?: Readonly<Record<string, unknown>> }): Promise<CloudResult<CloudAnswer>>;
  /** `POST /v1/web/account/deletion` with exactly `{ owned: [{ shop, name }] }` (items 344b, 344d): never retries on 401.
   *  On 200 `{ deleted: true }`, resets the refresh gate, calls `onConfirmed` at once (so the host can leave the signed-in
   *  screens before any slow cleanup), then forgets this device's Keychain session jar, unless a new sign-in has replaced
   *  the session in the meantime: that jar is then the new session's and is not ours to clear. */
  accountDeletion(
    owned: readonly { readonly shop: string; readonly name: string }[],
    onConfirmed?: () => void,
  ): Promise<CloudResult<CloudAnswer>>;
  /** `GET /v1/web/chat-links?shop=`: the workspace's open chat links (only the person's own for a helper), and whether making
   *  one is open. An answer with any link this build cannot read whole is `failed`, never a shorter list. Item 331f. */
  chatLinks(workspace: string): Promise<CloudResult<{ publishing: CloudChatPublishing; links: CloudChatLink[] }>>;
  /** `POST /v1/web/chat-links/ask` with exactly `{ shop, thread, includeDetails }` (owner only): opens the server-held ask to
   *  share that conversation as a read-only link. Nothing is shared until `chatLinkDecide` says yes to it. Refusals: 403
   *  `not_yours`, 403 `feature_disabled`, 404 `thread_not_found`, 409 `too_many`, 409 `too_many_asks`. */
  chatLinkAsk(workspace: string, thread: string, includeDetails: boolean): Promise<CloudResult<CloudShareAsk>>;
  /** `POST /v1/web/chat-links/ask/decision` with exactly `{ shop, approval, seenRevision, approve }`: the person's answer, settled
   *  once; a yes makes the link. Refusals: 409 `already_decided` (with `linkId` when that earlier yes made one), 410
   *  `approval_expired`, 403 `approval_owner_mismatch`, 409 `changed`, 404 `thread_not_found`, 409 `thread_changed` (the
   *  chat's title or number of messages is no longer what the ask named, so nothing was shared and the ask is still
   *  waiting: ask again to share the chat as it is now; item 331g), 409 `too_many`. An answer that is lost (`offline`,
   *  `failed`) is not known to have made nothing: read `chatLinks` before asking again. */
  chatLinkDecide(input: { workspace: string; approval: string; seenRevision: number; approve: boolean }):
    Promise<CloudResult<CloudShareDecision>>;
  /** `POST /v1/web/chat-links/stop` with exactly `{ shop, id }`: the link says it was switched off from then on. */
  chatLinkStop(workspace: string, id: string): Promise<CloudResult<{ id: string }>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whole seconds, as the contract gives a wait or a count: a whole number from 0. */
function whole(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

const ok = <T,>(value: T): CloudResult<T> => ({ ok: true, value });
const no = (refusal: CloudRefusal): CloudResult<never> => ({ ok: false, refusal });

/** The refusal an answer that was not 2xx is: its code, and the fields the contract puts beside it, each only when it is
 *  of the right type. Nothing else of the body is kept. */
function refusalOf(reply: { status: number; body: unknown; retryAfter?: number }): CloudRefusal {
  const body = isRecord(reply.body) ? reply.body : {};
  const code = typeof body.error === "string" && body.error ? body.error : `http_${reply.status}`;
  const triesLeft = whole(body.triesLeft);
  const retryAfter = whole(body.retryAfter) ?? whole(reply.retryAfter);
  const linkId = typeof body.linkId === "string" && body.linkId ? body.linkId : undefined;
  return {
    kind: "refused",
    status: reply.status,
    code,
    ...(triesLeft !== undefined ? { triesLeft } : {}),
    ...(retryAfter !== undefined ? { retryAfter } : {}),
    ...(linkId !== undefined ? { linkId } : {}),
  };
}

const good = (status: number) => status >= 200 && status < 300;

const PUBLISHING: readonly CloudChatPublishing[] = ["on", "feature_disabled", "web_origin_not_configured"];
/** A count or a time in milliseconds, as the chat links' answers carry them. */
const count = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** One chat link of an answer, read field by field, or null when this build cannot read it whole. */
export function chatLinkOf(value: unknown): CloudChatLink | null {
  if (!isRecord(value)) return null;
  const { id, thread, title, includeDetails } = value;
  const [createdAt, expiresAt, opens, messages] = [count(value.createdAt), count(value.expiresAt), count(value.opens), count(value.messages)];
  if (typeof id !== "string" || !id || typeof thread !== "string" || typeof title !== "string" || typeof includeDetails !== "boolean") return null;
  if (createdAt === null || expiresAt === null || opens === null || messages === null) return null;
  return { id, thread, title, includeDetails, createdAt, expiresAt, opens, messages };
}

/** The share ask of an answer, read field by field: only an ask of kind `public_post` for a chat link, whose detail is whole. */
export function shareAskOf(body: unknown): CloudShareAsk | null {
  const request = isRecord(body) && isRecord(body.request) ? body.request : null;
  const detail = request && isRecord(request.detail) ? request.detail : null;
  if (!request || !detail || request.kind !== "public_post" || detail.action !== "chat.link.create") return null;
  const { id } = request;
  const [revision, expiresAt, messages, copiesNewest, linkLastsMs] = [count(request.revision), count(request.expiresAt),
    count(detail.messages), count(detail.copiesNewest), count(detail.linkLastsMs)];
  if (typeof id !== "string" || !id || revision === null || revision < 1 || expiresAt === null) return null;
  if (typeof detail.threadId !== "string" || typeof detail.title !== "string" || typeof detail.includeDetails !== "boolean") return null;
  if (messages === null || copiesNewest === null || linkLastsMs === null) return null;
  return { id, revision, expiresAt, thread: detail.threadId, title: detail.title, messages, copiesNewest,
    includeDetails: detail.includeDetails, linkLastsMs };
}

/** A link's address as the API makes it: on the web app's origin, under `/shared/`. Anything else is not shown. */
const linkUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.pathname.startsWith("/shared/") ? value : null;
  } catch {
    return null;
  }
};

/** The workspaces of an answer, read field by field: an entry this build cannot read (a role it does not know above all)
 *  is left out, as is a second entry with the same id, and nothing else an entry held is kept. */
export function workspacesOf(body: unknown): CloudWorkspace[] {
  const entries = isRecord(body) && Array.isArray(body.shops) ? body.shops : [];
  const seen = new Set<string>();
  const out: CloudWorkspace[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const { id, name, ownerName, role, you, ready } = entry;
    if (!isWorkspaceId(id) || seen.has(id) || typeof name !== "string" || typeof ownerName !== "string") continue;
    if ((role !== "owner" && role !== "helper") || typeof ready !== "boolean") continue;
    seen.add(id);
    out.push({ id, name, ownerName, role, you: typeof you === "string" && you ? you : null, ready });
  }
  return out;
}

export function cloudClient(transport: CloudTransport): CloudClient {
  async function send(request: CloudRequest) {
    try {
      return await transport.send(request);
    } catch {
      // A transport that threw is one that got no answer; the page is told so, never the transport's own words.
      return { error: "failed" } as const;
    }
  }

  const errorRefusal = (error: "offline" | "failed" | "too_large"): CloudRefusal =>
    error === "too_large" ? { kind: "failed", tooLarge: true } : { kind: error };

  /** A call whose good answer is read by `read`; null from `read` is an answer the client cannot use. */
  async function call<T>(request: CloudRequest, read: (body: unknown) => T | null): Promise<CloudResult<T>> {
    const reply = await send(request);
    if ("error" in reply) return no(errorRefusal(reply.error));
    if (!good(reply.status)) return no(refusalOf(reply));
    const value = read(reply.body);
    return value === null ? no({ kind: "failed" }) : ok(value);
  }

  /** One send whose every answer is passed on, whatever its status. */
  async function plain(request: CloudRequest): Promise<CloudResult<CloudAnswer>> {
    const reply = await send(request);
    if ("error" in reply) return no(errorRefusal(reply.error));
    return ok({
      status: reply.status,
      body: reply.body,
      ...(reply.retryAfter !== undefined ? { retryAfter: reply.retryAfter } : {}),
    });
  }

  // The web proxy renews an expired access cookie from the sign-in cookie inside the request that finds it expired
  // (apps/api/src/web-session.ts `accessOf`), and a renewal spends the sign-in cookie's refresh grant: reads started
  // together all present the same grant, the first wins and the others are refused as signed out. So until one read has
  // been answered with the session still standing, the reads go one at a time, and the next ones then carry the renewed
  // cookies. `warm` is that knowledge; `leading` is the read that is finding out.
  let warm = false;
  // Whether a sign-out the server ended left this device's own session unforgotten, so it is still to be done.
  let unforgotten = false;
  // Counts the sessions this client has begun (each sign-in starts one). A sign-out or a retry that settles after a sign-in
  // has replaced the session it was forgetting must not write `unforgotten`, or it would re-arm a forget against the new one.
  let session = 0;
  let leading: Promise<unknown> | null = null;
  // Tracks a failed Keychain jar clear after a confirmed 200 account deletion so the next check retries only `forget()`
  // without repeating the deletion POST or reusing dead cookies.
  let pendingJarForget = false;
  // The clear a confirmed account deletion is running now. A sign-in waits for it: the native jar refuses (or wipes) the
  // answer of a request that began before a clear, which would spend the single-use code and leave the phone signed out.
  let deletionClear: Promise<void> | null = null;
  // Every account deletion on its way, not the newest alone: a second call that is refused at once must not release the
  // sign-in barrier the first still holds.
  const deletionsRunning = new Set<Promise<void>>();

  // The one retry in flight. A workspace check and a sign-in that overlap share it, so the native clear (which runs in its
  // own task on the phone) is never started twice and a sign-in request never begins while a clear is still pending.
  let retrying: Promise<boolean> | null = null;

  function retryPendingJarForget(): Promise<boolean> {
    if (!pendingJarForget) return Promise.resolve(true);
    if (retrying) return retrying;
    const run = (async (): Promise<boolean> => {
      let forgotten = false;
      try {
        forgotten = await transport.forget();
      } catch {
        forgotten = false;
      }
      if (forgotten) pendingJarForget = false;
      return forgotten;
    })();
    retrying = run;
    void run.then(() => {
      if (retrying === run) retrying = null;
    });
    return run;
  }

  const signedOut = (result: CloudResult<CloudAnswer>): boolean =>
    result.ok && result.value.status === 401 && isRecord(result.value.body) && result.value.body.error === "signed_out";

  async function gated(request: CloudRequest): Promise<CloudResult<CloudAnswer>> {
    if (request.signal?.aborted) return no({ kind: "offline" });
    // `plain` never rejects, so waiting on the leader cannot throw; whoever wakes first and finds nobody leading leads next.
    while (!warm && leading) await leading;
    if (request.signal?.aborted) return no({ kind: "offline" });
    if (warm) return plain(request);
    const mine = plain(request);
    leading = mine;
    const result = await mine;
    if (leading === mine) leading = null;
    // A 401 for a workspace session (`session_ended`) or any other answer below 500 still proves the person's sign-in held.
    if (result.ok && result.value.status < 500 && !signedOut(result)) warm = true;
    return result;
  }

  /** A call whose every answer is passed on, whatever its status. A read answered "signed out" asks once more through the
   *  gate: it may have lost the race above, or the access cookie may have run out since the last read, and then the renewal
   *  by whichever read goes first has already given the jar its new cookies. A sign-in that is really over is refused
   *  again by that renewal and stays an answer of signed out. Only an idempotent read is asked again: a write's 401 is
   *  shown as it came. */
  async function answer(request: CloudRequest, idempotentRead = request.method === "GET"): Promise<CloudResult<CloudAnswer>> {
    const first = await gated(request);
    if (!idempotentRead || request.signal?.aborted || !signedOut(first)) return first;
    warm = false;
    return gated(request);
  }

  /** A call through `answer` whose good answer is read by `read`, typed like `call`'s. */
  async function typed<T>(request: CloudRequest, read: (body: unknown) => T | null): Promise<CloudResult<T>> {
    const result = await answer(request);
    if (!result.ok) return result;
    if (!good(result.value.status)) return no(refusalOf(result.value));
    const value = read(result.value.body);
    return value === null ? no({ kind: "failed" }) : ok(value);
  }

  async function streamSend(body: Record<string, unknown>, callbacks: ChatStreamCallbacks): Promise<CloudResult<ChatSendStreamOutcome>> {
    if (!transport.sendStream) {
      const res = await answer({ method: "POST", path: "/v1/web/chat/messages", body });
      if (!res.ok) return res;
      return ok({
        kind: "json",
        status: res.value.status,
        body: res.value.body,
        ...(res.value.retryAfter !== undefined ? { retryAfter: res.value.retryAfter } : {}),
      });
    }
    if (callbacks.signal?.aborted) return ok({ kind: "stream_aborted" });
    while (!warm && leading) await leading;
    if (callbacks.signal?.aborted) return ok({ kind: "stream_aborted" });
    const requestId = REQUEST_ID_RE.test(callbacks.requestId) ? callbacks.requestId : generateRequestId();
    const run = async (): Promise<CloudResult<ChatSendStreamOutcome>> => {
      try {
        const reply = await transport.sendStream!({
          path: "/v1/web/chat/messages",
          body,
          requestId,
          ...(callbacks.signal ? { signal: callbacks.signal } : {}),
          ...(callbacks.onStart ? { onStart: callbacks.onStart } : {}),
          ...(callbacks.onDelta ? { onDelta: callbacks.onDelta } : {}),
          ...(callbacks.onDone ? { onDone: callbacks.onDone } : {}),
          ...(callbacks.onErrorFrame ? { onErrorFrame: callbacks.onErrorFrame } : {}),
        });
        if ("error" in reply) return no(errorRefusal(reply.error));
        return ok(reply);
      } catch {
        return callbacks.signal?.aborted ? ok({ kind: "stream_aborted" }) : no({ kind: "failed" });
      }
    };
    if (warm) return run();
    const mine = run();
    leading = mine;
    const result = await mine;
    if (leading === mine) leading = null;
    if (
      result.ok &&
      (result.value.kind !== "json" ||
        (result.value.status < 500 &&
          !(result.value.status === 401 && isRecord(result.value.body) && result.value.body.error === "signed_out")))
    ) {
      warm = true;
    }
    return result;
  }

  return {
    canStream: typeof transport.sendStream === "function",
    requestCode: (email) =>
      call({ method: "POST", path: "/v1/auth/email/code", body: { email } }, (body) => {
        if (!isRecord(body)) return null;
        const expiresIn = whole(body.expiresIn);
        const resendIn = whole(body.resendIn);
        return expiresIn === undefined || resendIn === undefined ? null : { expiresIn, resendIn };
      }),

    signIn: async (email, code) => {
      // A new sign-in is a new session: retry any pending dead-jar clear first, then establish the fresh session.
      // The code is single-use, so it is not spent while the dead jar still holds old cookies: the new session's cookies
      // would be cleared by the next pending clear and the person would be told they are signed out after signing in.
      // An account deletion still on its way is waited for first: its answer's Set-Cookie clears would otherwise apply to
      // the session this sign-in creates, and the single-use code would be spent on a session that is then ended.
      while (deletionsRunning.size > 0) await Promise.all([...deletionsRunning]);
      if (deletionClear) await deletionClear;
      if (!(await retryPendingJarForget())) return no({ kind: "failed" });
      warm = false;
      // Whatever an earlier sign-out left unforgotten is replaced by this session, so it is never forgotten later.
      unforgotten = false;
      session += 1;
      const result = await call({ method: "POST", path: "/v1/web/sign-in", body: { email, code } }, () => true as const);
      if (result.ok) pendingJarForget = false;
      return result;
    },

    workspaces: async () => {
      if (pendingJarForget) {
        const cleared = await retryPendingJarForget();
        if (!cleared) return ok({ signedIn: false, emailSignIn: true, jarCleanupFailed: true });
      }
      if (transport.mayHaveSession) {
        let may = true;
        try {
          may = await transport.mayHaveSession();
        } catch {
          // Not knowing is not knowing it is signed out: the API is asked.
        }
        // Nothing to send without a session; whether signing in by email is on is learnt when a code is asked for.
        if (!may) return ok({ signedIn: false, emailSignIn: true });
      }
      const reply = await send({ method: "POST", path: "/v1/web/shops", body: {} });
      if ("error" in reply) return no(errorRefusal(reply.error));
      if (good(reply.status) && isRecord(reply.body) && Array.isArray(reply.body.shops)) {
        return ok({ signedIn: true, workspaces: workspacesOf(reply.body) });
      }
      if (reply.status === 401 && isRecord(reply.body) && reply.body.error === "signed_out") {
        return ok({ signedIn: false, emailSignIn: reply.body.emailSignIn !== false });
      }
      return no(good(reply.status) ? { kind: "failed" } : refusalOf(reply));
    },

    /** True only when the transport says its jar holds no session; not knowing is false. */
    jarEmpty: async () => {
      try {
        return transport.mayHaveSession ? !(await transport.mayHaveSession()) : false;
      } catch {
        return false;
      }
    },

    signOut: async () => {
      const mine = session;
      const reply = await send({ method: "POST", path: "/v1/web/sign-out", body: {} });
      if ("error" in reply) return no(errorRefusal(reply.error));
      // An answer of signed out means the server holds no session for this device either, so it is forgotten as after a
      // sign-out that worked. Any other refusal keeps it: the person is told, and can try again.
      const ended = good(reply.status) || (reply.status === 401 && isRecord(reply.body) && reply.body.error === "signed_out");
      if (!ended) return no(refusalOf(reply));
      warm = false;
      let forgotten = false;
      try {
        forgotten = await transport.forget();
      } catch {
        forgotten = false;
      }
      // The server has ended the session even when this device could not forget it, and the caller needs to know that to
      // delete what was read under it.
      if (mine === session) unforgotten = !forgotten;
      return forgotten ? ok(true as const) : no({ kind: "failed", sessionEnded: true });
    },

    retryForget: async () => {
      if (!unforgotten) return true;
      const mine = session;
      let forgotten = false;
      try {
        forgotten = await transport.forget();
      } catch {
        forgotten = false;
      }
      if (mine === session) unforgotten = !forgotten;
      return forgotten;
    },

    approvals: (workspace, state) => answer({ method: "GET", path: "/v1/web/approvals", query: { shop: workspace, state } }),

    decide: (input) =>
      answer({
        method: "POST",
        path: `/v1/web/approvals/${encodeURIComponent(input.requestId)}/decision`,
        body: { shop: input.workspace, optionId: input.optionId, seenRevision: input.seenRevision },
      }),

    passOn: (input) =>
      answer({
        method: "POST",
        path: `/v1/web/approvals/${encodeURIComponent(input.requestId)}/pass-on`,
        body: { shop: input.workspace, note: input.note },
      }),

    threads: (workspace) => answer({ method: "GET", path: "/v1/web/chat/threads", query: { shop: workspace } }),

    thread: (workspace, id, page) =>
      answer({
        method: "GET",
        path: `/v1/web/chat/threads/${encodeURIComponent(id)}`,
        // Only the keys the route allows, each once, as `/app/`'s `webChatThread` sends them; the route refuses any other.
        query: {
          shop: workspace,
          ...(page?.before === undefined ? {} : { before: page.before }),
          ...(page?.limit === undefined ? {} : { limit: String(page.limit) }),
        },
      }),

    companion: (workspace) => answer({ method: "GET", path: "/v1/web/chat/companion", query: { shop: workspace } }),

    companionSend: (workspace, text, file, characterId) =>
      answer({
        method: "POST",
        path: "/v1/web/chat/messages",
        body: {
          shop: workspace,
          thread: "companion",
          text,
          ...(file ? { file } : {}),
          ...(characterId ? { characterId } : {}),
        },
      }),

    companionSendStream: (input, callbacks) =>
      streamSend(
        {
          shop: input.workspace,
          thread: "companion",
          text: input.text,
          ...(input.file ? { file: input.file } : {}),
          ...(input.characterId ? { characterId: input.characterId } : {}),
        },
        callbacks,
      ),

    chatSend: (workspace, thread, text) => answer({ method: "POST", path: "/v1/web/chat/messages", body: { shop: workspace, thread, text } }),

    chatSendStream: (input, callbacks) =>
      streamSend({ shop: input.workspace, thread: input.thread, text: input.text }, callbacks),

    stopChatTurn: async (workspace, requestId) => {
      if (!REQUEST_ID_RE.test(requestId)) return { ok: false, status: 400 };
      const reply = await send({
        method: "POST",
        path: "/v1/web/chat/stop",
        body: { shop: workspace, requestId },
      });
      if ("error" in reply) return { ok: false };
      if (reply.status === 200 && isRecord(reply.body)) {
        return { ok: true, delivered: reply.body.delivered === true };
      }
      return { ok: false, status: reply.status };
    },

    feed: (workspace, before) =>
      answer({ method: "GET", path: "/v1/web/feed", query: { shop: workspace, ...(before === undefined ? {} : { before }) } }),

    openChatRemoval: (workspace, id, title) =>
      answer({ method: "POST", path: "/v1/web/chat/threads/removal", body: { shop: workspace, id, title } }),

    decideChatRemoval: (workspace, approval, seenRevision, approve) =>
      answer({ method: "POST", path: "/v1/web/chat/threads/removal/decision", body: { shop: workspace, approval, seenRevision, approve } }),

    removeChat: (workspace, id, approval) =>
      answer({ method: "POST", path: "/v1/web/chat/threads/remove", body: { shop: workspace, id, approval } }),

    search: (input, options) =>
      answer(
        {
          method: "POST",
          path: "/v1/web/search",
          // Search words always travel in the JSON body and never in a URL query string because request logs retain URLs.
          body: {
            shop: input.workspace,
            q: input.q,
            ...(input.scope === undefined ? {} : { scope: input.scope }),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          },
          noStore: true,
          ...(options?.signal ? { signal: options.signal } : {}),
        },
        true,
      ),

    webShop: async (input) => {
      if (!ALLOWED_SHOP_ROUTES.has(input.route)) return no({ kind: "failed" });
      const [method, path] = input.route.split(" ") as ["GET" | "POST", string];
      return answer(
        method === "GET"
          ? { method, path, query: { shop: input.workspace } }
          : { method, path, body: { ...input.fields, shop: input.workspace } },
      );
    },

    accountDeletion: (owned, onConfirmed) => {
      const running: Promise<CloudResult<CloudAnswer>> = (async () => {
      const mine = session;
      // Exactly `{ owned: [{ shop, name }] }`: nothing else is copied in, and POST never retries on 401.
      const result = await answer({
        method: "POST",
        path: "/v1/web/account/deletion",
        body: { owned: owned.map(({ shop, name }) => ({ shop, name })) },
      });
      if (result.ok && result.value.status === 200 && isRecord(result.value.body) && result.value.body.deleted === true) {
        // The server cleared every session cookie on 200; reset the refresh gate and attempt to wipe this device's Keychain jar.
        // If `forget()` fails, keep the confirmed 200 outcome (never repeat the deletion POST) and track retryable jar cleanup.
        warm = false;
        // The signed-out screen comes first: private lists must not stay drawn while the Keychain erase is awaited.
        onConfirmed?.();
        // A sign-in that began while the deletion was on its way owns the jar now, so forgetting would end that session.
        if (mine !== session) return result;
        const clearing = (async (): Promise<boolean> => {
          let forgotten = false;
          try {
            forgotten = await transport.forget();
          } catch {
            forgotten = false;
          }
          pendingJarForget = !forgotten;
          return forgotten;
        })();
        deletionClear = clearing.then(() => undefined);
        const cleared = await clearing;
        deletionClear = null;
        if (!cleared) return ok({ ...result.value, jarCleanupFailed: true });
      }
      return result;
      })();
      // Tracked until it settles, so a sign-in waits for this answer's cookie clears before it starts its own session.
      const mark = running.then(() => undefined, () => undefined);
      deletionsRunning.add(mark);
      void mark.then(() => deletionsRunning.delete(mark));
      return running;
    },
    chatLinks: (workspace) =>
      typed({ method: "GET", path: "/v1/web/chat-links", query: { shop: workspace } }, (body) => {
        if (!isRecord(body) || !PUBLISHING.includes(body.publishing as CloudChatPublishing) || !Array.isArray(body.links)) return null;
        const links = body.links.map(chatLinkOf);
        return links.every((link): link is CloudChatLink => link !== null)
          ? { publishing: body.publishing as CloudChatPublishing, links } : null;
      }),

    chatLinkAsk: (workspace, thread, includeDetails) =>
      typed({ method: "POST", path: "/v1/web/chat-links/ask", body: { shop: workspace, thread, includeDetails } }, (body) => {
        const asked = shareAskOf(body);
        // The ask must name the conversation and the details choice this call asked for, or it is not one to answer.
        return asked && asked.thread === thread && asked.includeDetails === includeDetails ? asked : null;
      }),

    chatLinkDecide: (input) =>
      typed({ method: "POST", path: "/v1/web/chat-links/ask/decision",
        body: { shop: input.workspace, approval: input.approval, seenRevision: input.seenRevision, approve: input.approve } }, (body) => {
        if (!isRecord(body) || !isRecord(body.decision)) return null;
        if (!input.approve) return body.link === undefined ? { shared: false as const } : null;
        const link = isRecord(body.link) ? chatLinkOf(body.link) : null;
        const url = isRecord(body.link) ? linkUrl(body.link.url) : null;
        return link && url ? { shared: true as const, link, url } : null;
      }),

    chatLinkStop: (workspace, id) =>
      typed({ method: "POST", path: "/v1/web/chat-links/stop", body: { shop: workspace, id } }, (body) =>
        isRecord(body) && body.id === id ? { id } : null),
  };
}

/** Whole seconds from a `retry-after` header (integer delay-seconds or RFC 9110 IMF-fixdate HTTP-date). */
function headerSeconds(value: string | null, nowMs: number = Date.now()): number | undefined {
  return parseRetryAfterHeader(value, nowMs);
}

/** The web's transport, as `/app/` has always called the API: the browser's fetch on the API's origin. A web route sends
 *  this origin's cookies and the app's header (`x-manut-web: 1`), without which the API refuses it; the sign-in's open
 *  route sends neither, as the join page's call to it never has. No route carries a token. */
export function webTransport(options: { origin: string; fetch?: typeof fetch; now?: () => number }): CloudTransport {
  // Strip trailing slashes in a linear backward scan rather than `/\/+$/` to avoid polynomial regex backtracking (CodeQL #69).
  let end = options.origin.length;
  while (end > 0 && options.origin.charCodeAt(end - 1) === 47) end -= 1;
  const origin = options.origin.slice(0, end);
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const clock = options.now ?? Date.now;
  return {
    send: async (request) => {
      const web = request.path.startsWith("/v1/web/");
      const headers: Record<string, string> = { accept: "application/json" };
      if (web) headers["x-manut-web"] = "1";
      const init: RequestInit = { method: request.method, headers, credentials: web ? "same-origin" : "omit" };
      if (request.noStore || request.path === "/v1/web/tenant/export") init.cache = "no-store";
      if (request.signal) init.signal = request.signal;
      if (request.body !== undefined) {
        headers["content-type"] = "application/json";
        init.body = JSON.stringify(request.body);
      }
      const query = request.query && request.method === "GET" ? `?${new URLSearchParams(request.query).toString()}` : "";
      let response: Response;
      try {
        response = await doFetch(`${origin}${request.path}${query}`, init);
      } catch {
        return { error: "offline" };
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return { error: "failed" };
      }
      const retryAfter = headerSeconds(response.headers.get("retry-after"), clock());
      return { status: response.status, body, ...(retryAfter !== undefined ? { retryAfter } : {}) };
    },
    sendStream: async (request) => {
      if (request.path !== "/v1/web/chat/messages" || !REQUEST_ID_RE.test(request.requestId)) {
        return { error: "failed" };
      }
      const headers: Record<string, string> = {
        accept: STREAM_ACCEPT_HEADER,
        "x-manut-web": "1",
        [REQUEST_ID_HEADER]: request.requestId,
        "content-type": "application/json",
      };
      const init: RequestInit = {
        method: "POST",
        headers,
        credentials: "same-origin",
        body: JSON.stringify(request.body),
        ...(request.signal ? { signal: request.signal } : {}),
      };
      let response: Response;
      try {
        response = await doFetch(`${origin}${request.path}`, init);
      } catch {
        return request.signal?.aborted ? { kind: "stream_aborted" } : { error: "offline" };
      }
      if (isNdjsonResponse(response)) {
        return consumeChatNdjsonResponse(response, {
          ...(request.signal ? { signal: request.signal } : {}),
          ...(request.onStart ? { onStart: request.onStart } : {}),
          ...(request.onDelta ? { onDelta: request.onDelta } : {}),
          ...(request.onDone ? { onDone: request.onDone } : {}),
          ...(request.onErrorFrame ? { onErrorFrame: request.onErrorFrame } : {}),
        });
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return request.signal?.aborted ? { kind: "stream_aborted" } : { error: "failed" };
      }
      const retryAfter = headerSeconds(response.headers.get("retry-after"), clock());
      return { kind: "json", status: response.status, body, ...(retryAfter !== undefined ? { retryAfter } : {}) };
    },
    forget: async () => true,
  };
}
