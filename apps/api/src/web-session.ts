/// The owner's web app's session (docs/web-app.md; docs/pilot-api.md, "The web app's session"), and the one place the API
/// reads a cookie.
///
/// The app a person adds to their phone's home screen (apps/web, `/app/`) signs them in with a code sent to their email, as
/// the join page does, and keeps the sign-in after the app is closed. It keeps it in cookies this API sets and the page's
/// own script cannot read (`HttpOnly`), so no token ever reaches the page, and none can be taken from it by a script that
/// should not be there:
///
/// - `__Host-manut-sign-in`: the person's sign-in of the lifted auth, as its device id and refresh token, for the 30 days a
///   refresh lasts, renewed by each refresh up to the lifted auth's own cap of 90 days;
/// - `__Host-manut-access`: that sign-in's access token, for the hour it lasts;
/// - `__Host-manut-shop-<16 hex>`: one shop session for each shop the person is in (`mos1.` as its owner, `mhs1.` as a
///   helper), with the id it decides as, for the 30 days it lasts less an hour, so a session about to end is never sent.
///
/// Every route here is the app's alone, and this is the only code in the API that reads those cookies. Every other route
/// takes a bearer token in its `Authorization` header and nothing else, so no route the desktop or a helper's app calls
/// ever accepts a credential a browser sends by itself. Each route here hands the request to the route that does the work,
/// with the right bearer from the cookies: the lifted auth to sign in, refresh and sign out; the person's own routes for
/// their shops, self-serve shop creation, owner link codes and account deletion; and the shop's own session for approvals,
/// chat, routines, schedules, team controls, first-week questions, memory, budget, vault sign-ins and outposts, Google
/// Sheets, cloud consent and tenant export. So every action made here is made by the same code, under the same session and
/// role, as one from the desktop, and every approval goes through approval-core's rules.
///
/// Against requests another site makes a browser send (CSRF), three things, each enough alone for a browser that keeps to
/// the standards: the cookies are `SameSite=Strict`, so a browser sends none with a request another site starts; every
/// route needs the header `x-manut-web: 1`, which a page on another origin can send only after a CORS preflight that this
/// API never answers; and a request that says where it comes from (`Origin`, `Sec-Fetch-Site`) must say this origin, which
/// every change must say. The `__Host-` prefix makes the browser keep each cookie to this exact host, `Secure` and on
/// every path, so another host under the same domain can neither set one nor shadow it.
///
/// No answer here carries a token. The page learns that someone is signed in and which shops they are in, never a
/// credential, and every answer is `no-store` with no CORS headers.
///
/// A shop cookie lasts its session's 30 days, which can outlive the sign-in it was opened under: past the lifted auth's 90
/// days, or once the person's data is wiped. So every route that uses one checks the sign-in first (`stillSignedIn`), and
/// once it is over answers `signed_out` and clears every shop cookie the browser sent (`signedOut`): no shop session reads
/// or acts for a browser whose sign-in is over.

import { accountRoute, type AccountEnv } from "./account-deletion";
import { approvalsRoute, type ApprovalsEnv } from "./approvals";
import { sha256Hex } from "./auth";
import { readBodyBytes, readJsonBody } from "./body";
import { ownerVaultRoute } from "./browser-control";
import { chatRoute, MESSAGE_BODY_BYTES, type ChatEnv, type ChatOptions } from "./chat";
import { chatLinksRoute } from "./chat-links";
import { MESSAGE_ID, THREAD_ID } from "./chat-store";
import { isValidTenant } from "./companies";
import { emailExchange, emailSignIn, type EmailSignInEnv } from "./email-code";
import { googleRoute, type GoogleRouteEnv } from "./google-connect";
import { memoryRoute } from "./memory";
import { parseReceiptToken, RECEIPT_REFUSED, receiptRead } from "./receipt";
import { notifyRoute, type NotifyEnv } from "./notify";
import { hasExactly } from "./people";
import { routinesRoute, type RoutineEnv } from "./routines";
import { SEARCH_PATH, searchRoute } from "./search";
import { signUpsOpen, type SelfServeEnv } from "./self-serve";
import { budgetRoute, type BudgetEnv } from "./shop-budget";
import { readUpdates } from "./updates";
import { shopsRoute } from "./shops";
import type { VaultEnv } from "./sign-in-vault";
import { authCall, type TenantDataEnv } from "./tenant-data";

export type WebSessionEnv =
  ApprovalsEnv &
  TenantDataEnv &
  EmailSignInEnv &
  ChatEnv &
  RoutineEnv &
  BudgetEnv &
  VaultEnv &
  GoogleRouteEnv &
  SelfServeEnv &
  AccountEnv &
  NotifyEnv;

export type WebSessionFlags = () => Promise<{
  officeCloud: boolean;
  officeExternalWrites: boolean;
  buddyChat: boolean;
  /// Chat links' switch (chat-links.ts). Optional, so a caller that never proxies a chat link need not read it; absent is off.
  chatLinks?: boolean;
}>;

export const SIGN_IN_COOKIE = "__Host-manut-sign-in";
export const ACCESS_COOKIE = "__Host-manut-access";
export const SHOP_COOKIE_PREFIX = "__Host-manut-shop-";
export const WEB_ACCOUNT_DELETION_PATH = "/v1/web/account/deletion";
/// The web app's search (item 348a). The Worker's ingress gate counts it in `CHAT_LIMITER` with `POST /v1/search`.
export const WEB_SEARCH_PATH = "/v1/web/search";

/// Whether a path is the web app's chat proxy: `/v1/web/chat` and everything under `/v1/web/chat/`. The Worker's ingress
/// gate counts every call to one of these against `CHAT_LIMITER`, matching `isChatPath`, so the web proxy can never bypass
/// the chat's ingress limit.
export function isWebChatPath(pathname: string): boolean {
  return pathname === "/v1/web/chat" || pathname.startsWith("/v1/web/chat/");
}

/// The header every route here needs. A page on another origin cannot send it without a CORS preflight, which nothing in
/// this API answers.
const WEB_HEADER = "x-manut-web";

/// How long the sign-in cookie lasts: the 30 days a refresh token lasts (`REFRESH_TTL_SECONDS` in auth-object.ts). Each
/// refresh sets it again, and the lifted auth ends the chain after 90 days whatever the cookie says.
const SIGN_IN_MAX_AGE = 30 * 24 * 3600;
/// The access cookie goes this long before its token ends, so a token about to end is never sent.
const ACCESS_EARLY_SECONDS = 60;
/// A shop cookie goes an hour before its session ends, and the next read of the person's shops opens a new one.
const SHOP_EARLY_SECONDS = 3600;
const MAX_BODY_BYTES = 16 * 1024;
/// Account deletion allows up to 64 shops in `owned`, matching account-deletion.ts.
const DELETION_BODY_BYTES = 32 * 1024;
/// Chat thread removal bodies carry at most 64 KB in chat.ts, plus room for the `shop` selector field here.
const CHAT_REMOVAL_BODY_BYTES = 64 * 1024 + 512;
/// Chat messages may carry a text file, or a picture or a PDF as base64 (item 238j3), up to chat.ts's own message limit, plus room
/// for the `shop` selector field here, so the two limits never disagree.
const CHAT_MESSAGE_BODY_BYTES = MESSAGE_BODY_BYTES + 512;
/// A token of the lifted auth: 32 random bytes in hex (auth-object.ts, `randomToken`).
const LIFTED_TOKEN = /^[0-9a-f]{64}$/;
/// The device id this route mints for a sign-in: `web-` and a UUID. The page never names one.
const WEB_DEVICE = /^web-[0-9a-f-]{36}$/;
/// A shop session (people.ts): the kind, the shop in base64url and 32 random bytes in hex.
const SHOP_TOKEN = /^(mos1|mhs1)\.([A-Za-z0-9_-]{1,512})\.([0-9a-f]{64})$/;
/// Who a shop session decides as: an owner account's id or a helper's, as the shop's record names them.
const DECIDER = /^[A-Za-z0-9_.:-]{1,128}$/;

type Role = "owner" | "helper";

/// What the browser sent: the sign-in, its access token, and the shop sessions by cookie name.
type Jar = {
  signIn: { deviceId: string; refresh: string } | null;
  access: string | null;
  shops: Map<string, { as: string; token: string; device: string | null }>;
};

/// A shop as the app is told of it: who owns it, the person's role there and the id their decisions name, and whether a
/// session for it is ready. Never its session.
type ShopView = {
  id: string;
  name: string;
  ownerName: string;
  role: Role;
  you: string | null;
  ready: boolean;
  teamWaits?: string;
};

/// Allowed body fields for a shop-scoped write once `shop` is stripped: either an exact set of keys or an allowlist with
/// optional required keys for routes that take optional fields.
type KeysSpec =
  | { exact: readonly string[] }
  | { allowed: readonly string[]; required?: readonly string[] };

type InnerCall = (request: Request, url: URL) => Promise<Response | null>;

export type WebSessionOptions = { chat?: ChatOptions };

type ShopGetSpec = {
  innerPath: string;
  query: readonly string[];
  target: (env: WebSessionEnv, ctx: ExecutionContext, flags: WebSessionFlags, options?: WebSessionOptions) => InnerCall;
};

type ShopWriteSpec = {
  method: "POST" | "PUT";
  innerMethod?: "POST" | "PUT" | "DELETE";
  innerPath: string;
  keys: KeysSpec;
  maxBytes?: number;
  chatStream?: true;
  target: (env: WebSessionEnv, ctx: ExecutionContext, flags: WebSessionFlags, options?: WebSessionOptions) => InnerCall;
};

type ShopRouteEntry = {
  GET?: ShopGetSpec;
  POST?: ShopWriteSpec;
  PUT?: ShopWriteSpec;
};

const callApprovals = (env: WebSessionEnv, _ctx: ExecutionContext, flags: WebSessionFlags): InnerCall =>
  (request, url) => approvalsRoute(request, url, env, flags);
const callChat = (env: WebSessionEnv, ctx: ExecutionContext, flags: WebSessionFlags, options?: WebSessionOptions): InnerCall =>
  (request, url) => chatRoute(request, url, env, flags, {
    waitUntil: (work) => ctx.waitUntil(work),
    ...options?.chat,
  });
/// Chat links (chat-links.ts): the list, the ask to share one conversation and its decision, and a stop (item 331f), so
/// a device with no desktop runtime, the phone, shares through the same server-held ask the desktop uses.
const callChatLinks = (env: WebSessionEnv, _ctx: ExecutionContext, flags: WebSessionFlags): InnerCall =>
  (request, url) => chatLinksRoute(request, url, env, async () => ({ chatLinks: (await flags()).chatLinks === true }));
const callRoutines = (env: WebSessionEnv, ctx: ExecutionContext, _flags: WebSessionFlags): InnerCall =>
  (request, url) => routinesRoute(request, url, env, ctx);
const callMemory = (env: WebSessionEnv, ctx: ExecutionContext, _flags: WebSessionFlags): InnerCall =>
  (request, url) => memoryRoute(request, url, env, ctx);
const callBudget = (env: WebSessionEnv, _ctx: ExecutionContext, _flags: WebSessionFlags): InnerCall =>
  (request, url) => budgetRoute(request, url, env);
const callNotify = (env: WebSessionEnv, _ctx: ExecutionContext, _flags: WebSessionFlags): InnerCall =>
  (request, url) => notifyRoute(request, url, env);
const callUpdates = (env: WebSessionEnv, _ctx: ExecutionContext, _flags: WebSessionFlags): InnerCall =>
  (request, url) => readUpdates(request, url, env);
const callVault = (env: WebSessionEnv, _ctx: ExecutionContext, _flags: WebSessionFlags): InnerCall =>
  (request, url) => ownerVaultRoute(request, url, env);
const callGoogle = (env: WebSessionEnv, _ctx: ExecutionContext, flags: WebSessionFlags): InnerCall =>
  (request, url) => googleRoute(request, url, env, { flags });
const callShops = (env: WebSessionEnv, ctx: ExecutionContext, _flags: WebSessionFlags): InnerCall =>
  (request, url) => shopsRoute(request, url, env, ctx);
const callSearch = (env: WebSessionEnv, _ctx: ExecutionContext, _flags: WebSessionFlags): InnerCall =>
  (request, url) => searchRoute(request, url, env);

/// Every static shop-scoped proxy route under `/v1/web/*`. Each checks `stillSignedIn` before using the shop's cookie,
/// validates the query or body keys before forwarding, and passes the inner route's answer back through `passOn`.
const SHOP_ROUTES: ReadonlyMap<string, ShopRouteEntry> = new Map([
  // Approvals
  ["/v1/web/approvals", { GET: { innerPath: "/v1/approvals", query: ["state", "limit"], target: callApprovals } }],

  // Chat (static paths live here so `/removal` and `/remove` are never matched as a thread id)
  ["/v1/web/chat/threads", { GET: { innerPath: "/v1/chat/threads", query: [], target: callChat } }],
  // The shop's lifelong conversation with Manut (item 342a). Messages to it go through `/v1/web/chat/messages` with
  // `thread: "companion"`, a value the field already carries, so that route's allowlist is unchanged.
  ["/v1/web/chat/companion", { GET: { innerPath: "/v1/chat/companion", query: [], target: callChat } }],
  ["/v1/web/chat/messages", {
    POST: {
      method: "POST",
      innerPath: "/v1/chat/messages",
      keys: { allowed: ["thread", "text", "note", "sentOnFrom", "file", "characterId"], required: ["text"] },
      maxBytes: CHAT_MESSAGE_BODY_BYTES,
      chatStream: true,
      target: callChat,
    },
  }],
  ["/v1/web/chat/stop", {
    POST: {
      method: "POST",
      innerPath: "/v1/chat/stop",
      keys: { exact: ["requestId"] },
      target: callChat,
    },
  }],
  ["/v1/web/chat/threads/removal", {
    POST: {
      method: "POST",
      innerPath: "/v1/chat/threads/removal",
      keys: { exact: ["id", "title"] },
      maxBytes: CHAT_REMOVAL_BODY_BYTES,
      target: callChat,
    },
  }],
  ["/v1/web/chat/threads/removal/decision", {
    POST: {
      method: "POST",
      innerPath: "/v1/chat/threads/removal/decision",
      keys: { exact: ["approval", "seenRevision", "approve"] },
      maxBytes: CHAT_REMOVAL_BODY_BYTES,
      target: callChat,
    },
  }],
  // The owner's pin on a task thread (item 343), kept with the thread so it follows them to every device.
  ["/v1/web/chat/threads/pin", {
    POST: {
      method: "POST",
      innerPath: "/v1/chat/threads/pin",
      keys: { exact: ["id", "pinned"] },
      target: callChat,
    },
  }],
  // The owner's manual rename and one-time auto-title on a task thread (item 366).
  ["/v1/web/chat/threads/rename", {
    POST: {
      method: "POST",
      innerPath: "/v1/chat/threads/rename",
      keys: { exact: ["id", "title"] },
      target: callChat,
    },
  }],
  ["/v1/web/chat/threads/title", {
    POST: {
      method: "POST",
      innerPath: "/v1/chat/threads/title",
      keys: { exact: ["id"] },
      target: callChat,
    },
  }],
  // The workspace's model menu with each model's price (items 238i and 238ic): the same read and the same pick as the
  // desktop's, with the owner's session. A pick carries exactly `model` besides `shop`, so no other field reaches the
  // chat route, and choosing asks nothing there because every message is still held against the monthly cap.
  ["/v1/web/chat/model", {
    GET: { innerPath: "/v1/chat/model", query: [], target: callChat },
    POST: {
      method: "POST",
      innerPath: "/v1/chat/model",
      keys: { exact: ["model"] },
      target: callChat,
    },
  }],
  ["/v1/web/chat/threads/remove", {
    POST: {
      method: "POST",
      innerPath: "/v1/chat/threads/remove",
      keys: { exact: ["id", "approval"] },
      maxBytes: CHAT_REMOVAL_BODY_BYTES,
      target: callChat,
    },
  }],

  // Chat links (item 331f): no route here makes a link on a conversation's id alone; only the ask's yes does.
  ["/v1/web/chat-links", { GET: { innerPath: "/v1/chat-links", query: [], target: callChatLinks } }],
  ["/v1/web/chat-links/ask", {
    POST: { method: "POST", innerPath: "/v1/chat-links/ask", keys: { exact: ["thread", "includeDetails"] }, target: callChatLinks },
  }],
  ["/v1/web/chat-links/ask/decision", {
    POST: { method: "POST", innerPath: "/v1/chat-links/ask/decision", keys: { exact: ["approval", "seenRevision", "approve"] },
      target: callChatLinks },
  }],
  ["/v1/web/chat-links/stop", {
    POST: { method: "POST", innerPath: "/v1/chat-links/stop", keys: { exact: ["id"] }, target: callChatLinks },
  }],

  // Routines, schedules, team and first-week questions
  ["/v1/web/routines", {
    GET: { innerPath: "/v1/routines", query: [], target: callRoutines },
    POST: {
      method: "POST",
      innerPath: "/v1/routines",
      keys: { allowed: ["name", "action", "trigger", "timeZone", "asksFirst", "member", "draft", "createId"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/schedules", { GET: { innerPath: "/v1/schedules", query: [], target: callShops } }],
  ["/v1/web/routines/pause", {
    POST: { method: "POST", innerPath: "/v1/routines/pause", keys: { exact: ["routineId"] }, target: callRoutines },
  }],
  ["/v1/web/routines/resume", {
    POST: { method: "POST", innerPath: "/v1/routines/resume", keys: { exact: ["routineId"] }, target: callRoutines },
  }],
  // A routine's removal is the same three-step ask as a team member's: the exact routine and the name the owner saw, the
  // owner's one press, then the removal that consumes that yes (routines.ts, removal-approval.ts).
  ["/v1/web/routines/removal", {
    POST: { method: "POST", innerPath: "/v1/routines/removal", keys: { exact: ["routineId", "name"] }, target: callRoutines },
  }],
  ["/v1/web/routines/removal/decision", {
    POST: {
      method: "POST",
      innerPath: "/v1/routines/removal/decision",
      keys: { exact: ["approval", "seenRevision", "approve"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/routines/remove", {
    POST: { method: "POST", innerPath: "/v1/routines/remove", keys: { exact: ["routineId", "approval"] }, target: callRoutines },
  }],
  ["/v1/web/routines/allowance", {
    POST: {
      method: "POST",
      innerPath: "/v1/routines/allowance",
      // `from` and `to` are the night window the owner confirmed; the routine refuses with 409 when it has changed since.
      keys: { allowed: ["routineId", "scope", "from", "to"], required: ["routineId", "scope"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/routines/allowance/revoke", {
    POST: {
      method: "POST",
      innerPath: "/v1/routines/allowance/revoke",
      keys: { exact: ["routineId"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/team/pause", {
    POST: { method: "POST", innerPath: "/v1/team/pause", keys: { exact: [] }, target: callRoutines },
  }],
  ["/v1/web/team/resume", {
    POST: { method: "POST", innerPath: "/v1/team/resume", keys: { exact: [] }, target: callRoutines },
  }],
  ["/v1/web/team/member/pause", {
    POST: { method: "POST", innerPath: "/v1/team/member/pause", keys: { exact: ["member"] }, target: callRoutines },
  }],
  ["/v1/web/team/member/resume", {
    POST: { method: "POST", innerPath: "/v1/team/member/resume", keys: { exact: ["member"] }, target: callRoutines },
  }],
  ["/v1/web/team/add", {
    POST: { method: "POST", innerPath: "/v1/team/add", keys: { allowed: ["member", "addId"], required: ["member"] }, target: callRoutines },
  }],
  ["/v1/web/team/removal", {
    POST: { method: "POST", innerPath: "/v1/team/removal", keys: { exact: ["member"] }, target: callRoutines },
  }],
  ["/v1/web/team/removal/decision", {
    POST: {
      method: "POST",
      innerPath: "/v1/team/removal/decision",
      keys: { exact: ["approval", "seenRevision", "approve"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/team/remove", {
    POST: { method: "POST", innerPath: "/v1/team/remove", keys: { exact: ["member", "approval"] }, target: callRoutines },
  }],
  ["/v1/web/team/characters", {
    GET: { innerPath: "/v1/team/characters", query: [], target: callRoutines },
    POST: {
      method: "POST",
      innerPath: "/v1/team/characters",
      keys: { exact: ["character"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/team/characters/delete", {
    POST: {
      method: "POST",
      innerMethod: "DELETE",
      innerPath: "/v1/team/characters",
      keys: { exact: ["id"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/team/powers", {
    GET: { innerPath: "/v1/team/powers", query: ["member"], target: callRoutines },
    POST: {
      method: "POST",
      innerPath: "/v1/team/powers",
      keys: { exact: ["member", "power", "answer"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/team/members/propose", {
    POST: {
      method: "POST",
      innerPath: "/v1/team/members/propose",
      keys: { exact: ["sentence"] },
      target: callRoutines,
    },
  }],
  ["/v1/web/questions/answer", {
    POST: { method: "POST", innerPath: "/v1/questions/answer", keys: { exact: ["questionId", "text"] }, target: callRoutines },
  }],

  // Customize / Memory (owner forget settles once through the three-step removal approval)
  ["/v1/web/memory", { GET: { innerPath: "/v1/memory", query: [], target: callMemory } }],
  ["/v1/web/memory/remember", {
    POST: { method: "POST", innerPath: "/v1/memory/remember", keys: { exact: ["text"] }, target: callMemory },
  }],
  ["/v1/web/memory/confirm", {
    POST: { method: "POST", innerPath: "/v1/memory/confirm", keys: { exact: ["id"] }, target: callMemory },
  }],
  ["/v1/web/memory/correct", {
    POST: { method: "POST", innerPath: "/v1/memory/correct", keys: { exact: ["id", "text"] }, target: callMemory },
  }],
  ["/v1/web/memory/removal", {
    POST: { method: "POST", innerPath: "/v1/memory/removal", keys: { exact: ["id", "text"] }, target: callMemory },
  }],
  ["/v1/web/memory/removal/decision", {
    POST: {
      method: "POST",
      innerPath: "/v1/memory/removal/decision",
      keys: { exact: ["approval", "seenRevision", "approve"] },
      target: callMemory,
    },
  }],
  ["/v1/web/memory/forget", {
    POST: { method: "POST", innerPath: "/v1/memory/forget", keys: { exact: ["id", "approval"] }, target: callMemory },
  }],

  // Budget & limits
  ["/v1/web/budget", { GET: { innerPath: "/v1/budget", query: [], target: callBudget } }],

  // Manut's update feed (item 333a): the posts only. The live socket stays the desktop's, opened with its own ticket.
  ["/v1/web/feed", { GET: { innerPath: "/v1/feed", query: ["before", "limit"], target: callUpdates } }],

  // Search (item 348a): the words, the scope and the limit, and nothing else.
  // The words travel in the body, never the URL: Cloudflare's request logs keep each URL. A GET is refused (405).
  [WEB_SEARCH_PATH, {
    POST: {
      method: "POST",
      innerPath: SEARCH_PATH,
      keys: { allowed: ["q", "scope", "limit"], required: ["q"] },
      target: callSearch,
    },
  }],

  // Vault sign-ins and outposts (owner Connections)
  ["/v1/web/vault/sign-ins", {
    GET: { innerPath: "/v1/vault/sign-ins", query: [], target: callVault },
    POST: {
      method: "POST",
      innerPath: "/v1/vault/sign-ins",
      keys: { exact: ["site", "origins", "username", "password", "members"] },
      target: callVault,
    },
  }],
  ["/v1/web/vault/sign-ins/password", {
    POST: {
      method: "POST",
      innerPath: "/v1/vault/sign-ins/password",
      keys: { exact: ["signInId", "password"] },
      target: callVault,
    },
  }],
  ["/v1/web/vault/sign-ins/members", {
    POST: {
      method: "POST",
      innerPath: "/v1/vault/sign-ins/members",
      keys: { exact: ["signInId", "members"] },
      target: callVault,
    },
  }],
  ["/v1/web/vault/sign-ins/rename", {
    POST: {
      method: "POST",
      innerPath: "/v1/vault/sign-ins/rename",
      keys: { exact: ["signInId", "site"] },
      target: callVault,
    },
  }],
  ["/v1/web/vault/sign-ins/change", {
    POST: {
      method: "POST",
      innerPath: "/v1/vault/sign-ins/change",
      keys: { exact: ["signInId", "origins", "username", "password"] },
      target: callVault,
    },
  }],
  ["/v1/web/vault/sign-ins/remove", {
    POST: { method: "POST", innerPath: "/v1/vault/sign-ins/remove", keys: { exact: ["signInId"] }, target: callVault },
  }],
  ["/v1/web/vault/outposts", { GET: { innerPath: "/v1/vault/outposts", query: [], target: callVault } }],
  ["/v1/web/vault/outposts/rename", {
    POST: {
      method: "POST",
      innerPath: "/v1/vault/outposts/rename",
      keys: { exact: ["outpostId", "name"] },
      target: callVault,
    },
  }],
  ["/v1/web/vault/outposts/remove", {
    POST: { method: "POST", innerPath: "/v1/vault/outposts/remove", keys: { exact: ["outpostId"] }, target: callVault },
  }],

  // Google Sheets for Ton's books
  ["/v1/web/google", { GET: { innerPath: "/v1/google", query: [], target: callGoogle } }],
  ["/v1/web/google/connect", {
    POST: { method: "POST", innerPath: "/v1/google/connect", keys: { exact: [] }, target: callGoogle },
  }],
  ["/v1/web/google/disconnect", {
    POST: { method: "POST", innerPath: "/v1/google/disconnect", keys: { exact: [] }, target: callGoogle },
  }],
  ["/v1/web/google/books", {
    POST: { method: "POST", innerPath: "/v1/google/books", keys: { exact: ["month"] }, target: callGoogle },
  }],

  // Cloud consent and shop export
  ["/v1/web/consent/cloud", {
    GET: { innerPath: "/v1/consent/cloud", query: [], target: callShops },
    PUT: { method: "PUT", innerPath: "/v1/consent/cloud", keys: { exact: ["enabled"] }, target: callShops },
  }],
  ["/v1/web/tenant/export", { GET: { innerPath: "/v1/tenant/export", query: [], target: callShops } }],

  // Workspace notifications (notify.ts, item 349): this browser's subscription and the person's settings, under the shop
  // session the cookie holds, so the registration goes when that session ends at sign-out.
  ["/v1/web/notify", { GET: { innerPath: "/v1/notify", query: [], target: callNotify } }],
  ["/v1/web/notify/prefs", {
    PUT: { method: "PUT", innerPath: "/v1/notify/prefs", keys: { allowed: ["on", "quietHours"], required: ["on"] },
      target: callNotify },
  }],
  ["/v1/web/notify/device", {
    POST: { method: "POST", innerPath: "/v1/notify/device", keys: { allowed: ["web"], required: ["web"] }, target: callNotify },
  }],
  ["/v1/web/notify/device/remove", {
    POST: { method: "POST", innerPath: "/v1/notify/device/remove", keys: { exact: [] }, target: callNotify },
  }],
]);

/// `/v1/web/*`. Answers null for every other path. The browser checks come first, before the method or the cookies, so a
/// request another site made a browser send learns nothing, not even which routes exist.
export async function webSessionRoute(request: Request, url: URL, env: WebSessionEnv, ctx: ExecutionContext,
  flags: WebSessionFlags, options: WebSessionOptions = {}): Promise<Response | null> {
  if (!url.pathname.startsWith("/v1/web/")) return null;
  const refused = fromThisApp(request, url);
  if (refused) return refused;
  const jar = cookiesOf(request);
  try {
    // Signed-in person routes (mint, refresh, list shops, create shop, mint owner link code, sign out, delete account).
    if (url.pathname === "/v1/web/sign-in") return await signIn(request, url, env, ctx, jar);
    if (url.pathname === "/v1/web/shops") return await shops(request, url, env, ctx, jar);
    if (url.pathname === "/v1/web/shops/new") return await newShop(request, url, env, ctx, jar);
    if (url.pathname === "/v1/web/shops/owner-code") return await ownerCode(request, url, env, ctx, jar);
    if (url.pathname === "/v1/web/sign-out") return await signOut(request, url, env, ctx, jar);
    if (url.pathname === WEB_ACCOUNT_DELETION_PATH) return await accountDeletion(request, url, env, jar);

    // Static shop-scoped proxy routes. Checked before parameterized patterns so `/threads/remove` never matches `:id`.
    const entry = SHOP_ROUTES.get(url.pathname);
    if (entry) return await dispatchShopRoute(request, url, env, ctx, flags, jar, entry, options);

    // Parameterized shop-scoped proxy routes.
    const approval = /^\/v1\/web\/approvals\/([^/]+)\/(decision|pass-on)$/.exec(url.pathname);
    if (approval?.[1] && approval[2]) {
      if (request.method !== "POST") return answer({ error: "method_not_allowed" }, 405);
      const leaf = approval[2];
      return await shopWrite(request, url, env, jar, {
        method: "POST",
        innerPath: `/v1/approvals/${approval[1]}/${leaf}`,
        keys: leaf === "decision"
          ? { allowed: ["optionId", "seenRevision", "seenPayloadHash"], required: ["optionId", "seenRevision"] }
          : { exact: ["note"] },
        target: callApprovals,
      }, ctx, flags);
    }

    if (url.pathname === "/v1/web/receipt") return await receiptByLink(request, url, env, jar);
    if (url.pathname === "/v1/web/chat/link") return await chatByLink(request, url, env, jar, ctx, flags);

    const thread = /^\/v1\/web\/chat\/threads\/([^/]+)$/.exec(url.pathname);
    if (thread?.[1]) {
      if (request.method !== "GET") return answer({ error: "method_not_allowed" }, 405);
      return await shopGet(request, url, env, jar, {
        innerPath: `/v1/chat/threads/${thread[1]}`,
        query: ["before", "limit"],
        target: callChat,
      }, ctx, flags);
    }
  } catch {
    return answer({ error: "web_unavailable" }, 503);
  }
  return answer({ error: "not_found" }, 404);
}

// ---------------------------------------------------------------------------
// The browser's side
// ---------------------------------------------------------------------------

/// The refusal for a request this app's page did not make, or null. The header is needed on every route, reads included,
/// so no plain link or form can reach one; a request that names its origin must name this one; and a change must name
/// it, as every browser does on a POST or PUT.
export function fromThisApp(request: Request, url: URL): Response | null {
  if (request.headers.get(WEB_HEADER) !== "1") return answer({ error: "csrf_required" }, 403);
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== url.origin) return answer({ error: "origin_forbidden" }, 403);
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return answer({ error: "origin_forbidden" }, 403);
  if (request.method !== "GET" && origin === null) return answer({ error: "origin_forbidden" }, 403);
  return null;
}

/// The cookies this file sets, as the browser sent them. A value that is not one of ours, in shape, is left out, so it is
/// never forwarded as a bearer.
function cookiesOf(request: Request): Jar {
  const jar: Jar = { signIn: null, access: null, shops: new Map() };
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at <= 0) continue;
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (name === SIGN_IN_COOKIE && !jar.signIn) {
      const dot = value.lastIndexOf(".");
      const deviceId = value.slice(0, dot);
      const refresh = value.slice(dot + 1);
      if (dot > 0 && WEB_DEVICE.test(deviceId) && LIFTED_TOKEN.test(refresh)) jar.signIn = { deviceId, refresh };
    } else if (name === ACCESS_COOKIE && !jar.access) {
      if (LIFTED_TOKEN.test(value)) jar.access = value;
    } else if (name.startsWith(SHOP_COOKIE_PREFIX) && !jar.shops.has(name)) {
      // A value is `<device>!<as>~<token>`, bound to the sign-in that opened it. One without the binding (from before it
      // existed) reads as unbound and is never used: the shops listing replaces it.
      const bang = value.indexOf("!");
      const bound = bang > 0 && WEB_DEVICE.test(value.slice(0, bang));
      const device = bound ? value.slice(0, bang) : null;
      const rest = bound ? value.slice(bang + 1) : value;
      const tilde = rest.indexOf("~");
      const as = rest.slice(0, tilde);
      const token = rest.slice(tilde + 1);
      if (tilde > 0 && DECIDER.test(as) && SHOP_TOKEN.test(token)) jar.shops.set(name, { as, token, device });
    }
  }
  return jar;
}

/// The name of the cookie that holds the person's session for `shop`: the first 16 hex characters of the shop id's
/// SHA-256, since a shop id may hold characters a cookie name cannot.
export async function shopCookieName(shop: string): Promise<string> {
  return `${SHOP_COOKIE_PREFIX}${(await sha256Hex(shop)).slice(0, 16)}`;
}

/// The shop a shop session names, or null when it is not one. Naming a shop proves nothing; only that shop's record
/// holding the token does, which the route the token is sent to checks.
function tokenShop(token: string): string | null {
  const segment = SHOP_TOKEN.exec(token)?.[2];
  if (!segment) return null;
  try {
    const binary = atob(segment.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

function setCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Max-Age=${Math.max(0, Math.floor(maxAge))}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

function clearCookie(name: string): string {
  return `${name}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

/// An answer of this file: JSON, never stored by a browser or a proxy, with zero CORS headers and only the cookies and
/// safe extra headers (such as `retry-after`) it explicitly sets.
function answer(body: unknown, status = 200, cookies: readonly string[] = [], extra: Record<string, string> = {}): Response {
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store", ...extra });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

function retryHeader(response: Response): Record<string, string> {
  const retryAfter = response.headers.get("retry-after");
  return retryAfter ? { "retry-after": retryAfter } : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// Whether `body` matches `spec`: exact keys when `exact` is set, or every key in `allowed` plus every `required` key.
function keysMatch(body: Record<string, unknown>, spec: KeysSpec): boolean {
  if ("exact" in spec) return hasExactly(body, spec.exact);
  const present = Object.keys(body);
  return present.every((key) => spec.allowed.includes(key)) && (spec.required ?? []).every((key) => key in body);
}

/// A body of exactly `{}`, or none at all; anything else is refused, so nothing a page adds is ever read.
async function emptyBody(request: Request): Promise<Response | null> {
  const read = await readBodyBytes(request, MAX_BODY_BYTES);
  if (!read.ok) return answer({ error: read.error }, read.status);
  if (read.value.byteLength === 0) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(read.value));
  } catch {
    return answer({ error: "invalid_json" }, 400);
  }
  return isRecord(value) && Object.keys(value).length === 0 ? null : answer({ error: "invalid_request" }, 400);
}

// ---------------------------------------------------------------------------
// Handing a request on
// ---------------------------------------------------------------------------

/// A request to another route of this API, with `bearer` as its only credential and `body`, when given, as JSON.
function inner(url: URL, path: string, method: string, bearer: string, body?: unknown,
  extra?: { headers?: Record<string, string>; signal?: AbortSignal }): { request: Request; url: URL } {
  const target = new URL(path, url.origin);
  const headers = new Headers({ authorization: `Bearer ${bearer}`, ...extra?.headers });
  const init: RequestInit = { method, headers, ...(extra?.signal ? { signal: extra.signal } : {}) };
  if (body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(body);
  }
  return { request: new Request(target, init), url: target };
}

async function jsonOf(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

/// The person's access token, refreshed with the sign-in cookie when there is none or `again` is asked, with the cookies
/// a refresh sets added to `cookies`. Null when there is no sign-in, or the lifted auth ended it; a refresh that fails
/// for any other reason throws, so it is answered as the API being unavailable rather than as signed out.
///
/// A refused refresh clears no cookie: two of the person's tabs refreshing at once send the same refresh token, the
/// first gets the next one and the second is refused, and clearing on that refusal would sign out the first as well. A
/// sign-in cookie that no longer works only fails again, until a new sign-in replaces it or it runs out.
async function accessOf(env: WebSessionEnv, jar: Jar, cookies: string[], again = false): Promise<string | null> {
  if (jar.access && !again) return jar.access;
  if (!jar.signIn) return null;
  const response = await authCall(env, "/refresh", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken: jar.signIn.refresh, deviceId: jar.signIn.deviceId }) });
  if (response.status === 401) {
    await response.body?.cancel();
    return null;
  }
  const tokens = await jsonOf(response);
  if (!response.ok || !isRecord(tokens) || typeof tokens.accessToken !== "string" || !LIFTED_TOKEN.test(tokens.accessToken) ||
      typeof tokens.refreshToken !== "string" || !LIFTED_TOKEN.test(tokens.refreshToken)) {
    throw new Error("refresh_unavailable");
  }
  const life = typeof tokens.expiresIn === "number" ? tokens.expiresIn : 3600;
  jar.access = tokens.accessToken;
  jar.signIn = { deviceId: jar.signIn.deviceId, refresh: tokens.refreshToken };
  cookies.push(setCookie(ACCESS_COOKIE, tokens.accessToken, life - ACCESS_EARLY_SECONDS),
    setCookie(SIGN_IN_COOKIE, `${jar.signIn.deviceId}.${tokens.refreshToken}`, SIGN_IN_MAX_AGE));
  return tokens.accessToken;
}

/// Calls a signed-in person route with the person's access token, refreshing once on a 401 so an access token that just
/// expired or was rotated seamlessly renews. Returns null when the person is signed out.
async function withPersonSession(env: WebSessionEnv, jar: Jar, cookies: string[],
  run: (access: string) => Promise<Response | null>): Promise<Response | null> {
  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const access = await accessOf(env, jar, cookies, attempt > 0);
    if (!access) return null;
    response = await run(access);
    // An access token the lifted auth no longer holds (signed out elsewhere, or past its hour) is refreshed once.
    if (response?.status !== 401) break;
    await response.body?.cancel();
  }
  return !response || response.status === 401 ? null : response;
}

/// Ends, best effort, every session the browser holds: each shop session through `POST /v1/shops/session/end`, as the
/// desktop does on signing out, and the sign-in through the lifted auth's own `DELETE /v1/auth/session`, with an access
/// token refreshed for it when the browser holds none. A session that cannot be ended now runs out by itself: a shop
/// session in its 30 days, a sign-in in the hour its access token lasts and its refresh in 30 days. Answers how many shop
/// sessions ended.
async function endEverything(url: URL, env: WebSessionEnv, ctx: ExecutionContext, jar: Jar): Promise<number> {
  let ended = 0;
  for (const { token } of jar.shops.values()) {
    const end = inner(url, "/v1/shops/session/end", "POST", token, {});
    const response = await shopsRoute(end.request, end.url, env, ctx).catch(() => null);
    if (response?.ok) ended += 1;
    await response?.body?.cancel();
  }
  const scratch: string[] = [];
  let access = jar.access ?? (await accessOf(env, jar, scratch).catch(() => null));
  for (let attempt = 0; access && attempt < 2; attempt += 1) {
    const response = await authCall(env, "/session", { method: "DELETE", headers: { authorization: `Bearer ${access}` } });
    await response.body?.cancel();
    if (response.status !== 401 || attempt > 0) break;
    // The access cookie's token had already ended: a refresh gives one that ends the chain.
    access = await accessOf(env, jar, scratch, true).catch(() => null);
  }
  return ended;
}

/// Clears every cookie of this file the browser sent, and the sign-in's two whether it sent them or not.
function clearAll(jar: Jar): string[] {
  return [clearCookie(SIGN_IN_COOKIE), clearCookie(ACCESS_COOKIE), ...[...jar.shops.keys()].map(clearCookie)];
}

/// Whether the person's sign-in still holds, which every route here that uses a shop cookie asks first: a shop session
/// reads and acts on nothing for a browser whose sign-in is over, whether it ran out at the lifted auth's 90 days, ended
/// with the person's data, or was signed out. The access cookie's token is checked as the lifted auth checks every
/// session, and with none, or one it no longer holds, the sign-in cookie refreshes it, with the cookies that refresh sets
/// added to `cookies`. A check that cannot be made throws, so it is answered as the API being unavailable, never as
/// signed out, and clears nothing.
async function stillSignedIn(env: WebSessionEnv, jar: Jar, cookies: string[]): Promise<boolean> {
  if (jar.access) {
    const response = await authCall(env, "/verify", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: jar.access }) });
    const verified = await jsonOf(response);
    if (!response.ok || !isRecord(verified)) throw new Error("verify_unavailable");
    if (verified.ok === true) return true;
  }
  return (await accessOf(env, jar, cookies, true)) !== null;
}

/// What every route here answers once the sign-in is over: 401 `signed_out`, with `emailSignIn` as on opening, and every
/// shop cookie the browser sent cleared with the access cookie, so nothing it keeps can read or act for a shop any
/// more. The sign-in cookie is left as it is: another tab's refresh may just have set the one that works, and one that no
/// longer works only fails again, until a new sign-in replaces it or it runs out.
function signedOut(env: WebSessionEnv, jar: Jar): Response {
  return answer({ error: "signed_out", emailSignIn: emailSignIn(env) !== null }, 401,
    [clearCookie(ACCESS_COOKIE), ...[...jar.shops.keys()].map(clearCookie)]);
}

/// A shop cookie's value, bound to the sign-in whose device id is in the jar. A response that lands after the browser
/// switched accounts would otherwise install the previous person's shop session beside the new person's sign-in, and
/// `stillSignedIn` alone would let it through. Each sign-in has its own random device id, which a refresh keeps. With no
/// sign-in to bind to the value is left unbound, which `boundToSignIn` never accepts.
function shopValue(jar: Jar, as: string, token: string): string {
  return jar.signIn ? `${jar.signIn.deviceId}!${as}~${token}` : `${as}~${token}`;
}

/// Whether a held shop session was opened under the sign-in the browser holds now.
function boundToSignIn(jar: Jar, held: { device: string | null }): boolean {
  return held.device !== null && jar.signIn !== null && held.device === jar.signIn.deviceId;
}

/// The session the browser holds for `shop`, with its cookie's name, or null.
async function heldFor(jar: Jar, shop: string): Promise<{ name: string; token: string } | null> {
  const name = await shopCookieName(shop);
  const held = jar.shops.get(name);
  return held && tokenShop(held.token) === shop && boundToSignIn(jar, held) ? { name, token: held.token } : null;
}

/// A shop route's answer, passed on as it was, with its shop named on a 401, and the cookies a refresh of the sign-in set
/// (`cookies`). A shop session the shop no longer holds is answered 401 `session_ended`, and its cookie cleared, so the
/// app reads the person's shops again, which opens a new one; a session that removal or unlinking ended keeps its own
/// answer (`removed`, `unlinked`, with when), and its cookie is cleared too, as nothing can open it again.
async function passOn(response: Response, shop: string, name: string, cookies: readonly string[]): Promise<Response> {
  const contentType = response.headers.get("content-type") ?? "";
  if (response.status === 200 && contentType.toLowerCase().startsWith("application/x-ndjson")) {
    const headers = new Headers({
      "content-type": contentType,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      vary: "Accept",
    });
    for (const cookie of cookies) headers.append("set-cookie", cookie);
    return new Response(response.body, { status: 200, headers });
  }
  const body = await jsonOf(response);
  if (response.status === 401) {
    const ended = isRecord(body) && (body.error === "removed" || body.error === "unlinked") ? body : { error: "session_ended" };
    return answer({ ...ended, shop }, 401, [...cookies, clearCookie(name)]);
  }
  const vary = response.headers.get("vary");
  return answer(body, response.status, cookies, { ...retryHeader(response), ...(vary ? { vary } : {}) });
}

// ---------------------------------------------------------------------------
// Shop-scoped proxy helpers
// ---------------------------------------------------------------------------

/// Dispatches a static shop-scoped route by method, refusing any unsupported method with 405 before touching cookies.
async function dispatchShopRoute(request: Request, url: URL, env: WebSessionEnv, ctx: ExecutionContext,
  flags: WebSessionFlags, jar: Jar, entry: ShopRouteEntry, options: WebSessionOptions = {}): Promise<Response> {
  if (request.method === "GET" && entry.GET) return shopGet(request, url, env, jar, entry.GET, ctx, flags, options);
  if (request.method === "POST" && entry.POST) return shopWrite(request, url, env, jar, entry.POST, ctx, flags, options);
  if (request.method === "PUT" && entry.PUT) return shopWrite(request, url, env, jar, entry.PUT, ctx, flags, options);
  return answer({ error: "method_not_allowed" }, 405);
}

/// Proxies a `GET` route scoped to one shop: `?shop=<tenant>` plus only the query keys listed in `spec.query`, with no
/// repeated parameters. Checks `stillSignedIn` before forwarding with that shop's own session cookie.
async function shopGet(request: Request, url: URL, env: WebSessionEnv, jar: Jar, spec: ShopGetSpec,
  ctx: ExecutionContext, flags: WebSessionFlags, options: WebSessionOptions = {}): Promise<Response> {
  if (request.method !== "GET") return answer({ error: "method_not_allowed" }, 405);
  const names = [...url.searchParams.keys()];
  const shop = url.searchParams.get("shop");
  if (names.some((name) => name !== "shop" && !spec.query.includes(name)) ||
      names.length !== new Set(names).size || !isValidTenant(shop)) {
    return answer({ error: "invalid_request" }, 400);
  }
  const cookies: string[] = [];
  if (!(await stillSignedIn(env, jar, cookies))) return signedOut(env, jar);
  const held = await heldFor(jar, shop);
  if (!held) return answer({ error: "session_ended", shop }, 401, cookies);
  const query = new URLSearchParams();
  for (const name of spec.query) {
    const value = url.searchParams.get(name);
    // An empty `before` is the first page, as no `before` is: a client that always writes the parameter and leaves it empty
    // on its first request must not be refused by the inner route for an id that is not one (CodeRabbit on #525).
    if (value !== null && !(name === "before" && value === "")) query.set(name, value);
  }
  const targetPath = query.size > 0 ? `${spec.innerPath}?${query.toString()}` : spec.innerPath;
  const sent = inner(url, targetPath, "GET", held.token);
  const response = await spec.target(env, ctx, flags, options)(sent.request, sent.url);
  return response ? passOn(response, shop, held.name, cookies) : answer({ error: "not_found" }, 404, cookies);
}

/// The one answer for a chat link that opens nothing (item 331b): a chat that does not exist, one in a workspace the person
/// is not in or was removed from, one a helper may not read, and a link of the wrong shape all answer exactly this, so the
/// answer never says whether the chat or the workspace exists.
const CHAT_LINK_REFUSED = { error: "chat_not_found" } as const;

/// `GET /v1/web/chat/link?shop=<workspace>&thread=<chat id>[&before=<message id>]`: reads one chat a link names (item 331b,
/// docs/decisions/331b-chat-link.md). A chat link grants nothing: it is only the two ids, so the read is the chat read the
/// app already makes (`GET /v1/chat/threads/{id}` with the workspace's own session), and whoever opens the link must be
/// signed in and allowed to read that chat today. Signed out answers 401 `signed_out` as every route here does, so the
/// page can offer the sign-in and come back; a limit or an outage keeps its own answer. Everything else that is not the
/// chat answers 404 `chat_not_found`, the same body: no session for that workspace (not a member, or removed), a helper's
/// 403 `owner_only`, a removed or unlinked session's 401, no such chat, and a malformed id. `before` reads the page of
/// messages before that one, as the chat read's own `before` does, so a long chat can be read back on the same terms.
async function chatByLink(request: Request, url: URL, env: WebSessionEnv, jar: Jar, ctx: ExecutionContext,
  flags: WebSessionFlags): Promise<Response> {
  if (request.method !== "GET") return answer({ error: "method_not_allowed" }, 405);
  const names = [...url.searchParams.keys()];
  const shop = url.searchParams.get("shop");
  const thread = url.searchParams.get("thread");
  const before = url.searchParams.get("before");
  // A query with any other key, a key twice, or a `before` that is no message id is a request this app's page never makes.
  if (names.some((name) => name !== "shop" && name !== "thread" && name !== "before") ||
      names.length !== new Set(names).size || (before !== null && !MESSAGE_ID.test(before))) {
    return answer({ error: "invalid_request" }, 400);
  }
  const cookies: string[] = [];
  if (!(await stillSignedIn(env, jar, cookies))) return signedOut(env, jar);
  if (!isValidTenant(shop) || thread === null || !THREAD_ID.test(thread)) return answer(CHAT_LINK_REFUSED, 404, cookies);
  const held = await heldFor(jar, shop);
  if (!held) return answer(CHAT_LINK_REFUSED, 404, cookies);
  const page = before === null ? "" : `?before=${before}`;
  const sent = inner(url, `/v1/chat/threads/${thread}${page}`, "GET", held.token);
  // An outage in the chat read keeps the cookies `stillSignedIn` may just have refreshed: the old refresh token is spent, so
  // dropping them would sign the person out for good once the service is back (the deletion handler does the same).
  let response: Response | null;
  try {
    response = await callChat(env, ctx, flags)(sent.request, sent.url);
  } catch {
    return answer({ error: "web_unavailable" }, 503, cookies);
  }
  if (!response) return answer(CHAT_LINK_REFUSED, 404, cookies);
  if (response.ok) return answer(await jsonOf(response), 200, cookies);
  const body = await jsonOf(response);
  const error = isRecord(body) ? body.error : undefined;
  // A session that removal or unlinking ended can open nothing again, so its cookie goes, as `passOn` clears it.
  if (response.status === 401) return answer(CHAT_LINK_REFUSED, 404, [...cookies, clearCookie(held.name)]);
  if (response.status === 403 || response.status === 404 || error === "invalid_request") {
    return answer(CHAT_LINK_REFUSED, 404, cookies);
  }
  return answer(body, response.status, cookies, retryHeader(response));
}

/// `GET /v1/web/receipt?token=<receipt token>`: reads one payment's receipt for its page (item 331j, receipt.ts). The token
/// names a workspace and a payment and grants nothing, so the read is `GET /v1/receipt` under the person's own session for
/// that workspace, which checks in its handler that they are its owner. Every way of being refused answers one 404
/// `receipt_not_found` with no other word: a token of the wrong shape (refused before any lookup), signed out (the cookies
/// are still cleared, as every route here does), no session for that workspace, a helper, a removed session, a payment of
/// another workspace, one never confirmed and one that does not exist. An outage or a limit keeps its own answer, and the
/// refreshed sign-in cookies, so the page can say it could not read the receipt and try again.
async function receiptByLink(request: Request, url: URL, env: WebSessionEnv, jar: Jar): Promise<Response> {
  if (request.method !== "GET") return answer({ error: "method_not_allowed" }, 405);
  const names = [...url.searchParams.keys()];
  if (names.length !== 1 || names[0] !== "token") return answer(RECEIPT_REFUSED, 404);
  const named = parseReceiptToken(url.searchParams.get("token"));
  if (!named) return answer(RECEIPT_REFUSED, 404);
  const cookies: string[] = [];
  if (!(await stillSignedIn(env, jar, cookies))) {
    const ended = signedOut(env, jar);
    return answer(RECEIPT_REFUSED, 404, ended.headers.getSetCookie());
  }
  const held = await heldFor(jar, named.workspace);
  if (!held) return answer(RECEIPT_REFUSED, 404, cookies);
  const sent = inner(url, `/v1/receipt?id=${encodeURIComponent(named.paymentId)}`, "GET", held.token);
  let response: Response | null;
  try {
    response = await receiptRead(sent.request, sent.url, env);
  } catch {
    return answer({ error: "web_unavailable" }, 503, cookies);
  }
  if (!response) return answer(RECEIPT_REFUSED, 404, cookies);
  const body = await jsonOf(response);
  if (response.ok) return answer(body, 200, cookies);
  if (response.status === 401) return answer(RECEIPT_REFUSED, 404, [...cookies, clearCookie(held.name)]);
  if (response.status === 403 || response.status === 404 || response.status === 400) return answer(RECEIPT_REFUSED, 404, cookies);
  return answer(body, response.status, cookies, retryHeader(response));
}

/// Proxies a `POST` or `PUT` route scoped to one shop: no query string, JSON body holding `shop` plus only the keys
/// allowed by `spec.keys`. Strips `shop`, checks `stillSignedIn`, and forwards the remaining body with that shop's own
/// session cookie so role, tenant and approval-core enforcement run identically to the desktop.
async function shopWrite(request: Request, url: URL, env: WebSessionEnv, jar: Jar, spec: ShopWriteSpec,
  ctx: ExecutionContext, flags: WebSessionFlags, options: WebSessionOptions = {}): Promise<Response> {
  if (request.method !== spec.method) return answer({ error: "method_not_allowed" }, 405);
  if (url.search !== "") return answer({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, spec.maxBytes ?? MAX_BODY_BYTES);
  if (!parsed.ok) return answer({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.shop)) return answer({ error: "invalid_request" }, 400);
  const { shop, ...rest } = body;
  if (!keysMatch(rest, spec.keys)) return answer({ error: "invalid_request" }, 400);
  const cookies: string[] = [];
  if (!(await stillSignedIn(env, jar, cookies))) return signedOut(env, jar);
  const held = await heldFor(jar, shop);
  if (!held) return answer({ error: "session_ended", shop }, 401, cookies);
  const extraHeaders: Record<string, string> = {};
  if (spec.chatStream) {
    const accept = request.headers.get("accept");
    if (accept !== null) extraHeaders.accept = accept;
    const reqId = request.headers.get("x-manut-request-id");
    if (reqId !== null) extraHeaders["x-manut-request-id"] = reqId;
  }
  const sent = inner(
    url,
    spec.innerPath,
    spec.innerMethod ?? spec.method,
    held.token,
    rest,
    spec.chatStream ? { headers: extraHeaders, signal: request.signal } : undefined,
  );
  const response = await spec.target(env, ctx, flags, options)(sent.request, sent.url);
  return response ? passOn(response, shop, held.name, cookies) : answer({ error: "not_found" }, 404, cookies);
}

// ---------------------------------------------------------------------------
// Signed-in person routes
// ---------------------------------------------------------------------------

/// `POST /v1/web/sign-in` with exactly `{ email, code }`: signs in with a code sent by email, as `POST /v1/auth/exchange`
/// does with `provider: "email"`, under a device id this route mints, and keeps the sign-in in cookies. Whatever the
/// browser held before (another person's sign-in, or this person's older one) is ended and cleared first, so a sign-in
/// never shows one person another's shops. The exchange's refusals are answered as it answers them: 401 `wrong_code` with
/// `triesLeft`, 401 `code_ended`, 400 `invalid_request` and 400 `email_not_configured`.
async function signIn(request: Request, url: URL, env: WebSessionEnv, ctx: ExecutionContext, jar: Jar): Promise<Response> {
  if (request.method !== "POST") return answer({ error: "method_not_allowed" }, 405);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return answer({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !hasExactly(body, ["email", "code"])) return answer({ error: "invalid_request" }, 400);
  const deviceId = `web-${crypto.randomUUID()}`;
  const asked = emailExchange({ provider: "email", email: body.email, code: body.code, deviceId });
  if (!asked) return answer({ error: "invalid_request" }, 400);
  if (!emailSignIn(env)) return answer({ error: "email_not_configured" }, 400);
  const response = await authCall(env, "/exchange", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "email", email: asked.address, code: asked.code, deviceId }) });
  const result = await jsonOf(response);
  if (!response.ok) {
    // Only the exchange's own refusals are passed on, field by field; anything else is the API failing.
    if (isRecord(result) && typeof result.error === "string" && (response.status === 400 || response.status === 401)) {
      const triesLeft = typeof result.triesLeft === "number" ? { triesLeft: result.triesLeft } : {};
      return answer({ error: result.error, ...triesLeft }, response.status);
    }
    return answer({ error: "auth_unavailable" }, 503);
  }
  if (!isRecord(result) || typeof result.accessToken !== "string" || !LIFTED_TOKEN.test(result.accessToken) ||
      typeof result.refreshToken !== "string" || !LIFTED_TOKEN.test(result.refreshToken)) {
    return answer({ error: "auth_unavailable" }, 503);
  }
  await endEverything(url, env, ctx, jar);
  const life = typeof result.expiresIn === "number" ? result.expiresIn : 3600;
  return answer({ signedIn: true }, 200, [
    ...[...jar.shops.keys()].map(clearCookie),
    setCookie(ACCESS_COOKIE, result.accessToken, life - ACCESS_EARLY_SECONDS),
    setCookie(SIGN_IN_COOKIE, `${deviceId}.${result.refreshToken}`, SIGN_IN_MAX_AGE),
  ]);
}

/// `POST /v1/web/shops` with `{}`: the shops the person is in (`GET /v1/shops`), each with a session ready: one the
/// browser holds is kept, and one it lacks is opened (`POST /v1/shops/session`) and kept, so a helper's phone counts as
/// one device for its 30 days rather than one each time the app opens. A cookie for a shop the person is no longer in
/// (removed, unlinked or deleted) is cleared. 401 `signed_out` when there is no sign-in or the lifted auth ended it, with
/// `emailSignIn`, whether signing in by email is on, so the app can say on opening that it is not, and every shop cookie
/// cleared (`signedOut`); 503 `shops_unavailable` when the shops cannot be read. A shop whose session could not be opened
/// is listed with `ready: false`.
async function shops(request: Request, url: URL, env: WebSessionEnv, ctx: ExecutionContext, jar: Jar): Promise<Response> {
  if (request.method !== "POST") return answer({ error: "method_not_allowed" }, 405);
  const refused = await emptyBody(request);
  if (refused) return refused;
  const cookies: string[] = [];
  const listed = await withPersonSession(env, jar, cookies, (access) => {
    const list = inner(url, "/v1/shops", "GET", access);
    return shopsRoute(list.request, list.url, env, ctx);
  });
  if (!listed) return signedOut(env, jar);
  const body = await jsonOf(listed);
  if (!listed.ok || !isRecord(body) || !Array.isArray(body.shops)) return answer({ error: "shops_unavailable" }, 503, cookies);
  const access = jar.access ?? "";
  const kept = new Set<string>();
  const views: ShopView[] = [];
  for (const entry of body.shops) {
    if (!isRecord(entry) || !isValidTenant(entry.id) || typeof entry.name !== "string" || typeof entry.ownerName !== "string" ||
        (entry.role !== "owner" && entry.role !== "helper")) continue;
    const name = await shopCookieName(entry.id);
    if (kept.has(name)) continue;
    kept.add(name);
    const shop: Omit<ShopView, "you" | "ready"> = {
      id: entry.id,
      name: entry.name,
      ownerName: entry.ownerName,
      role: entry.role,
      ...(typeof entry.teamWaits === "string" ? { teamWaits: entry.teamWaits } : {}),
    };
    const held = jar.shops.get(name);
    if (held && tokenShop(held.token) === shop.id && boundToSignIn(jar, held)) {
      views.push({ ...shop, you: held.as, ready: true });
      continue;
    }
    const open = inner(url, "/v1/shops/session", "POST", access, { shop: shop.id });
    const opened = await shopsRoute(open.request, open.url, env, ctx);
    const session = opened ? await jsonOf(opened) : null;
    const token = isRecord(session) && isRecord(session.session) ? session.session.accessToken : undefined;
    const expiresAt = isRecord(session) && isRecord(session.session) ? session.session.expiresAt : undefined;
    const role = isRecord(session) ? session.role : undefined;
    const as = isRecord(session) && isRecord(session.account) ? session.account.id
      : isRecord(session) && isRecord(session.helper) ? session.helper.id : undefined;
    if (opened?.ok && typeof token === "string" && tokenShop(token) === shop.id && typeof expiresAt === "string" &&
        (role === "owner" || role === "helper") && typeof as === "string" && DECIDER.test(as)) {
      const seconds = (Date.parse(expiresAt) - Date.now()) / 1000 - SHOP_EARLY_SECONDS;
      cookies.push(setCookie(name, shopValue(jar, as, token), seconds));
      views.push({ ...shop, role, you: as, ready: true });
    } else {
      views.push({ ...shop, you: null, ready: false });
    }
  }
  for (const name of jar.shops.keys()) if (!kept.has(name)) cookies.push(clearCookie(name));
  return answer({ shops: views }, 200, cookies);
}

/// `POST /v1/web/shops/new` with exactly `{ name, ownerName, template }`: makes a self-serve shop for the signed-in person
/// through `POST /v1/shops/new`. The inner route returns the newly minted owner session token, which this proxy stores in
/// an `HttpOnly` shop cookie and strips from the JSON response so no bearer token ever reaches browser script.
async function newShop(request: Request, url: URL, env: WebSessionEnv, ctx: ExecutionContext, jar: Jar): Promise<Response> {
  if (request.method !== "POST") return answer({ error: "method_not_allowed" }, 405);
  // Closed: nothing is read and AUTH is not woken while sign-ups are closed, matching self-serve.ts.
  if (!signUpsOpen(env)) return answer({ error: "sign_ups_closed" }, 403);
  if (url.search !== "") return answer({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return answer({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !hasExactly(body, ["name", "ownerName", "template"])) {
    return answer({ error: "invalid_request" }, 400);
  }
  const cookies: string[] = [];
  const response = await withPersonSession(env, jar, cookies, (access) => {
    const create = inner(url, "/v1/shops/new", "POST", access, body);
    // The inner route counts every make against the source it came from (self-serve.ts, `SELF_SERVE_MAKES_PER_SOURCE_DAY`)
    // and makes nothing when it cannot read one, so the browser's own address, which Cloudflare set on the outer request,
    // goes with it. A browser cannot set this header on the outer request: Cloudflare replaces it at the edge.
    const ip = request.headers.get("cf-connecting-ip");
    if (ip !== null) create.request.headers.set("cf-connecting-ip", ip);
    return shopsRoute(create.request, create.url, env, ctx);
  });
  if (!response) return signedOut(env, jar);
  const result = await jsonOf(response);
  if (!response.ok) return answer(result, response.status, cookies, retryHeader(response));
  if (!isRecord(result)) return answer({ error: "web_unavailable" }, 503, cookies);
  const shop = isRecord(result.shop) ? result.shop : null;
  const session = isRecord(result.session) ? result.session : null;
  const account = isRecord(result.account) ? result.account : null;
  const shopId = shop && isValidTenant(shop.id) ? shop.id : null;
  const token = session && typeof session.accessToken === "string" ? session.accessToken : null;
  const expiresAt = session && typeof session.expiresAt === "string" ? session.expiresAt : null;
  const as = account && typeof account.id === "string" && DECIDER.test(account.id) ? account.id : null;
  if (!shop || !shopId || typeof shop.name !== "string" || typeof shop.ownerName !== "string" ||
      result.role !== "owner" || !token || tokenShop(token) !== shopId || !expiresAt || !as) {
    return answer({ error: "web_unavailable" }, 503, cookies);
  }
  const seconds = (Date.parse(expiresAt) - Date.now()) / 1000 - SHOP_EARLY_SECONDS;
  cookies.push(setCookie(await shopCookieName(shopId), shopValue(jar, as, token), seconds));
  return answer({
    shop: { id: shopId, name: shop.name, ownerName: shop.ownerName, template: shop.template ?? null },
    role: "owner",
    account: { id: as },
    you: as,
    ready: true,
    ...(typeof result.teamWaits === "string" ? { teamWaits: result.teamWaits } : {}),
  }, response.status, cookies);
}

/// `POST /v1/web/shops/owner-code` with `{}` or no body: mints a one-use operator link code for the signed-in person
/// through `POST /v1/shops/owner-code`.
async function ownerCode(request: Request, url: URL, env: WebSessionEnv, ctx: ExecutionContext, jar: Jar): Promise<Response> {
  if (request.method !== "POST") return answer({ error: "method_not_allowed" }, 405);
  if (url.search !== "") return answer({ error: "invalid_request" }, 400);
  const refused = await emptyBody(request);
  if (refused) return refused;
  const cookies: string[] = [];
  const response = await withPersonSession(env, jar, cookies, (access) => {
    const ask = inner(url, "/v1/shops/owner-code", "POST", access, {});
    return shopsRoute(ask.request, ask.url, env, ctx);
  });
  if (!response) return signedOut(env, jar);
  return answer(await jsonOf(response), response.status, cookies, retryHeader(response));
}

/// `POST /v1/web/sign-out` with `{}`: ends every session the browser holds (`endEverything`) and clears every cookie,
/// whether or not each could be ended, so the browser keeps nothing. With nothing held it changes nothing and answers the
/// same.
async function signOut(request: Request, url: URL, env: WebSessionEnv, ctx: ExecutionContext, jar: Jar): Promise<Response> {
  if (request.method !== "POST") return answer({ error: "method_not_allowed" }, 405);
  const refused = await emptyBody(request);
  if (refused) return refused;
  const shopsEnded = await endEverything(url, env, ctx, jar);
  return answer({ signedOut: true, shopsEnded }, 200, clearAll(jar));
}

/// `POST /v1/web/account/deletion` with exactly `{ owned: [{ shop, name }] }`: deletes the signed-in person's own account
/// through `POST /v1/account/deletion`. On success, every web cookie is cleared (just like sign-out) without emitting any
/// refreshed session cookie. On a refusal or an incomplete wipe, the session cookies remain so the person can correct a
/// name or retry to finish the deletion.
async function accountDeletion(request: Request, url: URL, env: WebSessionEnv, jar: Jar): Promise<Response> {
  if (request.method !== "POST") return answer({ error: "method_not_allowed" }, 405);
  if (url.search !== "") return answer({ error: "invalid_request" }, 400);
  const parsed = await readJsonBody<unknown>(request, DELETION_BODY_BYTES);
  if (!parsed.ok) return answer({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !hasExactly(body, ["owned"])) return answer({ error: "invalid_request" }, 400);
  const cookies: string[] = [];
  let response: Response | null;
  try {
    response = await withPersonSession(env, jar, cookies, (access) => {
      const del = inner(url, "/v1/account/deletion", "POST", access, body);
      return accountRoute(del.request, del.url, env);
    });
  } catch {
    // The sign-in may have been rotated just before AUTH failed: the new cookies must reach the browser, or its old
    // grant is already spent and the next try answers signed_out although nothing was deleted.
    return answer({ error: "web_unavailable" }, 503, cookies);
  }
  if (!response) return signedOut(env, jar);
  const result = await jsonOf(response);
  if (response.ok) return answer(result, response.status, clearAll(jar));
  return answer(result, response.status, cookies);
}
