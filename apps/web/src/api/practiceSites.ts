import { encodeDecision, encodeRequest, InMemoryApprovalStore, type ApprovalOption } from "@manut/approval-core";
import type { WebAnswer, WebShop, WebShopCall } from "./types";

/// Sites and Data controls in practice mode (item 344b): the practice owner's saved sign-ins, outposts, Google Sheets, export and
/// chats, answered as the API's `/v1/web/*` routes answer them (docs/pilot-api.md, "The owner's vault and outposts", "Google
/// Sheets for Ton's books", "Chat"), so the pages cannot tell practice from the real thing.
///
/// A password is checked for its length and then dropped: practice keeps only when one was set, as the vault answers only that.
/// A chat's removal is a request in approval-core's own store, opened by step 1, settled once by step 2 (only the owner), and
/// consumed once by step 3, so a Keep, an expired ask or a second Delete is refused exactly as the API refuses it. Google is
/// connected in practice with a sheet, and Ton is in his practice days, so sending a month keeps a draft and reaches nothing; a
/// Connect answers `google_not_configured`, since no environment has the OAuth client yet and practice never opens Google.
///
/// practiceControls.ts has already refused a helper (`owner_only`) and a session that ended before a call reaches here.

const MINUTE = 60_000;
const MEMBERS = new Set(["nam", "pim", "ton", "kit"]);
const OPTIONS: readonly ApprovalOption[] = [
  { id: "remove", label: "Delete", effect: "approve" },
  { id: "keep", label: "Keep", effect: "decline" },
];

type SignIn = { id: string; site: string; origins: string[]; username: string; members: string[]; state: "working" | "broken"; passwordSetAt: string; brokenAt: string | null;
  brokenBy: string | null; lastUsedAt: string | null; lastUsedBy: string | null; createdAt: string };
type Outpost = { id: string; name: string; kind: "this_mac" | "cloud"; status: "online" | "asleep"; lastHeartbeatAt: string | null; createdAt: string };
type Thread = { id: string; title: string; createdAt: string; updatedAt: string; messageCount: number };

const refusal = (status: number, error: string): WebAnswer => ({ status, body: { error } });
const ok = (body: unknown): WebAnswer => ({ status: 200, body });
const hasControl = (text: string) => [...text].some((c) => (c.codePointAt(0) ?? 0) < 32 || c.codePointAt(0) === 127);

/// Origins as the vault takes them: 1 to 5, distinct, each `https` and written exactly as a browser writes `location.origin`.
function originsOk(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 5 || new Set(value).size !== value.length) return false;
  return value.every((o) => {
    if (typeof o !== "string") return false;
    try {
      const url = new URL(o);
      return url.protocol === "https:" && url.origin === o;
    } catch {
      return false;
    }
  });
}
const siteOk = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && [...v.trim()].length <= 80 && !hasControl(v);
const usernameOk = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && [...v].length <= 256 && !hasControl(v);
const passwordOk = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 1024;
const membersOk = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && new Set(v).size === v.length && v.every((m) => typeof m === "string" && MEMBERS.has(m));

/// The month a Bangkok clock is in, `YYYY-MM`.
function bangkokMonth(at: number): string {
  const d = new Date(at + 7 * 60 * MINUTE);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export type PracticeSites = (shop: WebShop & { you: string }, call: WebShopCall) => Promise<WebAnswer>;

/// One practice world's Sites and Data routes for the owner's workspace. `now` is the world's clock.
export function practiceSites(now: () => number): PracticeSites {
  const iso = (ms: number) => new Date(ms).toISOString();
  const at = now();
  const signIns: SignIn[] = [
    { id: "si-shopee", site: "Shopee Seller Centre", origins: ["https://seller.shopee.co.th"], username: "baanmali.official", members: ["nam", "ton"], state: "working",
      passwordSetAt: iso(at - 20 * 24 * 60 * MINUTE), brokenAt: null, brokenBy: null, lastUsedAt: iso(at - 3 * 60 * MINUTE), lastUsedBy: "nam", createdAt: iso(at - 20 * 24 * 60 * MINUTE) },
    { id: "si-lazada", site: "Lazada Seller Center", origins: ["https://sellercenter.lazada.co.th"], username: "fon@baanmali.example", members: ["pim"], state: "broken",
      passwordSetAt: iso(at - 60 * 24 * 60 * MINUTE), brokenAt: iso(at - 2 * 24 * 60 * MINUTE), brokenBy: "pim", lastUsedAt: null, lastUsedBy: null, createdAt: iso(at - 60 * 24 * 60 * MINUTE) },
  ];
  const outposts: Outpost[] = [
    { id: "op-mac", name: "This Mac", kind: "this_mac", status: "online", lastHeartbeatAt: iso(at - 20_000), createdAt: iso(at - 30 * 24 * 60 * MINUTE) },
    { id: "op-cloud", name: "Cloud outpost", kind: "cloud", status: "asleep", lastHeartbeatAt: null, createdAt: iso(at - 10 * 24 * 60 * MINUTE) },
  ];
  const threads: Thread[] = [
    { id: "cht-practice-1", title: "What should I post this week?", createdAt: iso(at - 26 * 60 * MINUTE), updatedAt: iso(at - 25 * 60 * MINUTE), messageCount: 4 },
    { id: "cht-practice-2", title: "Reply to the late parcel customers", createdAt: iso(at - 3 * 24 * 60 * MINUTE), updatedAt: iso(at - 3 * 24 * 60 * MINUTE), messageCount: 6 },
  ];
  let google = true;
  let made = 0;
  const store = new InMemoryApprovalStore({ now });
  /// Which chat each removal request names, and whether its single use is spent.
  const removals = new Map<string, { shop: string; thread: string; spent: boolean }>();

  const signInOf = (id: unknown) => signIns.find((s) => s.id === id);
  const outpostOf = (id: unknown) => outposts.find((o) => o.id === id);
  const view = (s: SignIn) => ({ ...s, origins: [...s.origins], members: [...s.members], passwordSet: true });

  return async (shop, call) => {
    const f = call.fields ?? {};
    switch (call.route) {
      case "GET /v1/web/vault/sign-ins":
        return ok({ tenant: shop.id, signIns: signIns.map(view) });
      case "POST /v1/web/vault/sign-ins": {
        if (!siteOk(f.site)) return refusal(400, "invalid_site");
        if (!originsOk(f.origins)) return refusal(400, "invalid_origins");
        if (!usernameOk(f.username)) return refusal(400, "invalid_username");
        if (!passwordOk(f.password)) return refusal(400, "invalid_password");
        if (!membersOk(f.members)) return refusal(400, "invalid_members");
        if (signIns.length >= 50) return refusal(409, "too_many_sign_ins");
        const s: SignIn = { id: `si-practice-${++made}`, site: f.site.trim(), origins: [...f.origins], username: f.username, members: [...f.members], state: "working",
          passwordSetAt: iso(now()), brokenAt: null, brokenBy: null, lastUsedAt: null, lastUsedBy: null, createdAt: iso(now()) };
        signIns.push(s);
        return ok({ signIn: view(s) });
      }
      case "POST /v1/web/vault/sign-ins/password": {
        const s = signInOf(f.signInId);
        if (!s) return refusal(404, "sign_in_not_found");
        if (!passwordOk(f.password)) return refusal(400, "invalid_password");
        Object.assign(s, { passwordSetAt: iso(now()), state: "working", brokenAt: null, brokenBy: null });
        return ok({ signIn: view(s) });
      }
      case "POST /v1/web/vault/sign-ins/members": {
        const s = signInOf(f.signInId);
        if (!s) return refusal(404, "sign_in_not_found");
        if (!membersOk(f.members)) return refusal(400, "invalid_members");
        s.members = [...f.members];
        return ok({ signIn: view(s) });
      }
      case "POST /v1/web/vault/sign-ins/rename": {
        const s = signInOf(f.signInId);
        if (!s) return refusal(404, "sign_in_not_found");
        if (!siteOk(f.site)) return refusal(400, "invalid_site");
        s.site = f.site.trim();
        return ok({ signIn: view(s) });
      }
      case "POST /v1/web/vault/sign-ins/change": {
        const s = signInOf(f.signInId);
        if (!s) return refusal(404, "sign_in_not_found");
        if (!originsOk(f.origins)) return refusal(400, "invalid_origins");
        if (!usernameOk(f.username)) return refusal(400, "invalid_username");
        if (f.password !== null && !passwordOk(f.password)) return refusal(400, "invalid_password");
        const origins = f.origins;
        const same = f.username === s.username && origins.length === s.origins.length && origins.every((o) => s.origins.includes(o));
        if (same) return refusal(400, "no_change");
        // A stored password is typed only where it was given: a new account or a new address needs it typed again.
        const narrowing = f.username === s.username && origins.every((o) => s.origins.includes(o));
        if (f.password === null && !narrowing) return refusal(400, "password_required");
        s.origins = [...origins];
        s.username = f.username;
        if (f.password !== null) Object.assign(s, { passwordSetAt: iso(now()), state: "working", brokenAt: null, brokenBy: null });
        return ok({ signIn: view(s) });
      }
      case "POST /v1/web/vault/sign-ins/remove": {
        const i = signIns.findIndex((s) => s.id === f.signInId);
        if (i < 0) return refusal(404, "sign_in_not_found");
        signIns.splice(i, 1);
        return ok({ removed: true, signInId: f.signInId });
      }
      case "GET /v1/web/vault/outposts":
        return ok({ tenant: shop.id, outposts: outposts.map((o) => ({ ...o })) });
      case "POST /v1/web/vault/outposts/rename": {
        const o = outpostOf(f.outpostId);
        if (!o) return refusal(404, "outpost_not_found");
        if (!siteOk(f.name)) return refusal(400, "invalid_name");
        o.name = f.name.trim();
        return ok({ outpost: { ...o } });
      }
      case "POST /v1/web/vault/outposts/remove": {
        const i = outposts.findIndex((o) => o.id === f.outpostId);
        if (i < 0) return refusal(404, "outpost_not_found");
        outposts.splice(i, 1);
        return ok({ removed: true, outpostId: f.outpostId, stepsRefused: 0, grantsRefused: 0 });
      }
      case "GET /v1/web/google":
        return ok({
          connected: google,
          connection: google
            ? { id: "gc-practice", connectedAt: iso(at - 12 * 24 * 60 * MINUTE), state: "working",
                sheet: { id: "practice-sheet", title: `Manut AI books: ${shop.name}`, tab: "Books", url: null, appended: [] } }
            : null,
        });
      case "POST /v1/web/google/connect":
        return refusal(503, "google_not_configured");
      case "POST /v1/web/google/disconnect":
        if (!google) return refusal(404, "not_connected");
        google = false;
        return ok({ disconnected: true, revoked: true });
      case "POST /v1/web/google/books": {
        const month = typeof f.month === "string" ? f.month : "";
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return refusal(400, "invalid_request");
        if (!google) return refusal(409, "not_connected");
        if (month >= bangkokMonth(now())) return refusal(409, "month_not_over");
        // Ton's practice days: a draft of the append, and nothing reaches Google.
        return ok({ taskId: `task-books-${month}`, member: "ton", outcome: "done",
          draft: { attemptId: `att-books-${month}`, member: "ton", job: "books_sheet", text: `Ton drafted the books for ${month}. In practice, nothing was sent to Google.`,
            about: { month }, send: { answer: "draft_only", kind: "command" }, at: iso(now()) } });
      }
      case "GET /v1/web/tenant/export":
        return ok({ tenant: shop.id, exportedAt: iso(now()), signIns: signIns.map(view), outposts, chat: { threads }, practice: true });
      case "GET /v1/web/chat/threads":
        return ok({ threads: threads.map((t) => ({ ...t })) });
      case "POST /v1/web/chat/threads/removal": {
        const thread = threads.find((t) => t.id === f.id);
        if (!thread) return refusal(404, "thread_not_found");
        if (thread.title !== f.title) return refusal(409, "thread_changed");
        const id = `practice-chat-removal-${++made}`;
        const opened = await store.open({ id, kind: "command", options: OPTIONS, expiresAt: now() + 10 * MINUTE,
          detail: { action: "chat.thread.remove", tenant: shop.id, shopName: shop.name, threadId: thread.id, title: thread.title } });
        if (!opened.ok) return refusal(409, "approval_mismatch");
        removals.set(id, { shop: shop.id, thread: thread.id, spent: false });
        return ok({ request: encodeRequest(opened.request) });
      }
      case "POST /v1/web/chat/threads/removal/decision": {
        const held = removals.get(String(f.approval));
        if (!held || held.shop !== shop.id) return refusal(404, "approval_not_found");
        const result = await store.decide({ requestId: String(f.approval), optionId: f.approve === true ? "remove" : "keep",
          seenRevision: typeof f.seenRevision === "number" ? f.seenRevision : 0, decidedBy: shop.you, role: shop.role }, { running: {} });
        if (result.ok) return ok({ decision: encodeDecision(result.decision) });
        return refusal(result.refused === "expired" ? 410 : 409, result.refused);
      }
      case "POST /v1/web/chat/threads/remove": {
        const held = removals.get(String(f.approval));
        if (!held || held.shop !== shop.id) return refusal(404, "approval_not_found");
        if (held.thread !== f.id) return refusal(409, "approval_mismatch");
        const record = await store.get(String(f.approval));
        if (!record) return refusal(404, "approval_not_found");
        if (record.request.expiresAt !== undefined && record.request.expiresAt <= now()) return refusal(410, "approval_expired");
        if (record.status !== "decided") return refusal(409, "approval_required");
        if (record.decision.optionId !== "remove") return refusal(409, "approval_declined");
        if (held.spent) return refusal(409, "approval_consumed");
        const i = threads.findIndex((t) => t.id === f.id);
        if (i < 0) return refusal(404, "thread_not_found");
        held.spent = true;
        threads.splice(i, 1);
        return ok({ id: f.id });
      }
      default:
        return refusal(404, "not_found");
    }
  };
}
