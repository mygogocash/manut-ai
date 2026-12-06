// Sites and Data controls on `/app/` (item 344b): thin readers and writers over the web's shop routes (`PilotApi.webShop`) and the
// account's deletion (`PilotApi.webAccountDeletion`), for the shared views in `@manut/mobile-ui` (SitesPage, DataPage). Each rule is
// kept here once:
//
// - an answer is read field by field, and one this build cannot read is a refusal (`bad_response`), never a guess; no answer of the
//   vault has a password in it, and none is read;
// - a password is a parameter of one call, put in that call's body and nowhere else: not kept, not logged, not in an error;
// - Google's consent page is taken only from `https://accounts.google.com`, so a wrong answer cannot send the owner elsewhere;
// - a chat's removal is the API's three steps, and step 3 is refused here unless step 2 came back as the owner's yes for the very
//   ask step 1 opened, for that chat and its exact title, before it ran out (as Customize's Forget, controls.ts);
// - the account's deletion keeps the exact confirmation a stopped deletion was sent with, and sends that again unchanged
//   (docs/pilot-api.md, `POST /v1/web/account/deletion`): never one rebuilt from the workspaces listed now.
import { decodeDecision, decodeRequest, toKnownRequest, type ApprovalRequest } from "@manut/approval-core";
import type { BooksRun, ChatItem, DataApi, GoogleState, OutpostItem, OwnedConfirmation, RemovalAsk, SignInItem, SitesApi } from "@manut/mobile-ui/shell";
import type { PilotApi, WebShop } from "../api";
import { call, isRecord, text } from "./controls";

const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x): x is string => typeof x === "string") ? [...v] : null);

function signInOf(raw: unknown): SignInItem | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  const site = text(raw.site);
  const username = text(raw.username);
  const origins = strings(raw.origins);
  const members = strings(raw.members);
  const passwordSetAt = text(raw.passwordSetAt);
  if (id === null || site === null || username === null || origins === null || members === null || passwordSetAt === null) return null;
  if (raw.state !== "working" && raw.state !== "broken") return null;
  // Only these fields are kept: whatever else an answer held is dropped here.
  return { id, site, origins, username, members, broken: raw.state === "broken", passwordSetAt };
}

function outpostOf(raw: unknown): OutpostItem | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  const name = text(raw.name);
  if (id === null || name === null || (raw.kind !== "this_mac" && raw.kind !== "cloud") || (raw.status !== "online" && raw.status !== "asleep")) return null;
  return { id, name, kind: raw.kind, online: raw.status === "online" };
}

/** A link the page may open: an `https` address, or nothing. */
function httpsUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    return new URL(v).protocol === "https:" ? v : null;
  } catch {
    return null;
  }
}

function googleOf(raw: unknown): GoogleState | null {
  if (!isRecord(raw) || typeof raw.connected !== "boolean") return null;
  const c = isRecord(raw.connection) ? raw.connection : null;
  if (!raw.connected || !c) return { connected: false, broken: null, sheet: null };
  const broken = c.state === "broken" ? (isRecord(c.broken) ? text(c.broken.words) : null) ?? "" : null;
  const sheet = isRecord(c.sheet) && text(c.sheet.title) !== null ? { title: c.sheet.title as string, url: httpsUrl(c.sheet.url) } : null;
  return { connected: true, broken, sheet };
}

function booksOf(raw: unknown): BooksRun | null {
  if (!isRecord(raw)) return null;
  if (raw.outcome === "asked") return { outcome: "asked" };
  if (raw.outcome === "done") {
    const draft = isRecord(raw.draft) ? text(raw.draft.text) : null;
    return draft === null ? null : { outcome: "done", text: draft };
  }
  // Pause everyone ends a running job as `cancelled` with its reason (`team_paused`), which reads as a failed run that says why.
  if (raw.outcome === "failed" || raw.outcome === "cancelled") return { outcome: "failed", reason: text(raw.reason) ?? raw.outcome };
  return null;
}

/** Google's consent page, only from Google's own sign-in host. */
export function consentUrl(raw: unknown): string | null {
  if (!isRecord(raw)) return null;
  const url = httpsUrl(raw.url);
  if (url === null) return null;
  return new URL(url).hostname === "accounts.google.com" ? url : null;
}

/** Sites for one owned workspace. The API refuses a helper every one of these routes (`owner_only`), and the app draws no tile then. */
export function sitesApi(api: PilotApi, shop: string): SitesApi {
  const one = (body: unknown) => (isRecord(body) ? signInOf(body.signIn) : null);
  const outpost = (body: unknown) => (isRecord(body) ? outpostOf(body.outpost) : null);
  return {
    signIns: () =>
      call(api, shop, "GET /v1/web/vault/sign-ins", undefined, (body) => {
        if (!isRecord(body) || !Array.isArray(body.signIns)) return null;
        const items = body.signIns.map(signInOf);
        return items.every((s): s is SignInItem => s !== null) ? items : null;
      }),
    add: (s, password) =>
      call(api, shop, "POST /v1/web/vault/sign-ins", { site: s.site, origins: [...s.origins], username: s.username, password, members: [...s.members] }, one),
    setPassword: (id, password) => call(api, shop, "POST /v1/web/vault/sign-ins/password", { signInId: id, password }, one),
    setMembers: (id, members) => call(api, shop, "POST /v1/web/vault/sign-ins/members", { signInId: id, members: [...members] }, one),
    rename: (id, site) => call(api, shop, "POST /v1/web/vault/sign-ins/rename", { signInId: id, site }, one),
    change: (id, origins, username, password) => call(api, shop, "POST /v1/web/vault/sign-ins/change", { signInId: id, origins: [...origins], username, password }, one),
    remove: (id) => call(api, shop, "POST /v1/web/vault/sign-ins/remove", { signInId: id }, (body) => (isRecord(body) && body.removed === true && body.signInId === id ? id : null)),
    outposts: () =>
      call(api, shop, "GET /v1/web/vault/outposts", undefined, (body) => {
        if (!isRecord(body) || !Array.isArray(body.outposts)) return null;
        const items = body.outposts.map(outpostOf);
        return items.every((o): o is OutpostItem => o !== null) ? items : null;
      }),
    renameOutpost: (id, name) => call(api, shop, "POST /v1/web/vault/outposts/rename", { outpostId: id, name }, outpost),
    removeOutpost: (id) => call(api, shop, "POST /v1/web/vault/outposts/remove", { outpostId: id }, (body) => (isRecord(body) && body.removed === true && body.outpostId === id ? id : null)),
    google: () => call(api, shop, "GET /v1/web/google", undefined, googleOf),
    connect: () => call(api, shop, "POST /v1/web/google/connect", {}, consentUrl),
    disconnect: async () => {
      // `call` reads a null as an answer it cannot read, so the yes is read as `true` and handed on as `null`.
      const got = await call(api, shop, "POST /v1/web/google/disconnect", {}, (body) => (isRecord(body) && body.disconnected === true ? true : null));
      return got.ok ? { ok: true, value: null } : got;
    },
    books: (month) => call(api, shop, "POST /v1/web/google/books", { month }, booksOf),
  };
}

/** Saves `text` as a file the person keeps, through the browser's own download. */
export function downloadFile(name: string, body: string): void {
  const url = URL.createObjectURL(new Blob([body], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has the file by the end of this task; the address is let go after it.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** The file an export is saved as: the workspace and the day, in letters a file name can hold everywhere. */
export function exportName(shop: string, at: number): string {
  const safe = shop.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "workspace";
  return `manut-ai-export-${safe}-${new Date(at).toISOString().slice(0, 10)}.json`;
}

/** A confirmation a stopped account deletion was sent with, kept for this page's life (a sign-in again keeps it), so the retry sends
 *  exactly it. It names workspaces and their names, which the person typed, and nothing secret. */
let heldDeletion: OwnedConfirmation | null = null;

/** Whether a stopped account deletion is waiting to be finished. */
export function hasHeldDeletion(): boolean {
  return heldDeletion !== null;
}

/** For tests: forget what a stopped deletion held. */
export function forgetHeldDeletion(): void {
  heldDeletion = null;
}

type Held = { request: ApprovalRequest; chat: string; approved: boolean; spent: boolean };

export interface DataOptions {
  /** Called once the account is deleted: the API has cleared every cookie, and the app goes to its signed-out page. */
  onDeleted: () => void;
  save?: (name: string, body: string) => void;
  now?: () => number;
}

/** Data controls for one owned workspace, and the account's deletion, which names every workspace the person owns. */
export function dataApi(api: PilotApi, shop: string, shops: readonly WebShop[], options: DataOptions): DataApi {
  const now = options.now ?? Date.now;
  const save = options.save ?? downloadFile;
  const held = new Map<string, Held>();
  const owned: OwnedConfirmation = shops.filter((one) => one.role === "owner").map((one) => ({ shop: one.id, name: one.name }));
  return {
    owned,
    async exportData() {
      const got = await call(api, shop, "GET /v1/web/tenant/export", undefined, (body) => (isRecord(body) && body.tenant === shop ? body : null));
      if (!got.ok) return got;
      const name = exportName(shop, now());
      try {
        save(name, JSON.stringify(got.value, null, 2));
      } catch {
        return { ok: false, code: "save_failed" };
      }
      return { ok: true, value: name };
    },
    chats: () =>
      call(api, shop, "GET /v1/web/chat/threads", undefined, (body) => {
        if (!isRecord(body) || !Array.isArray(body.threads)) return null;
        const items = body.threads.map((t): ChatItem | null => {
          if (!isRecord(t)) return null;
          const id = text(t.id);
          const title = text(t.title);
          return id === null || title === null || typeof t.messageCount !== "number" ? null : { id, title, messageCount: t.messageCount };
        });
        return items.every((c): c is ChatItem => c !== null) ? items : null;
      }),

    // Step 1: the ask must be a command naming this chat and its exact title, in this workspace, offering Delete (approve) and Keep
    // (decline), and not already over. Anything else is not shown as the person's question.
    openChatRemoval: (chat) =>
      call(api, shop, "POST /v1/web/chat/threads/removal", { id: chat.id, title: chat.title }, (body): RemovalAsk | null => {
        try {
          const request = isRecord(body) ? toKnownRequest(decodeRequest(body.request)) : undefined;
          const detail = request && isRecord(request.detail) ? request.detail : null;
          if (!request || request.kind !== "command" || !detail || !request.expiresAt || request.expiresAt <= now()) return null;
          if (detail.action !== "chat.thread.remove" || detail.threadId !== chat.id || detail.title !== chat.title || detail.tenant !== shop) return null;
          if (!request.options.some((o) => o.id === "remove" && o.effect === "approve") || !request.options.some((o) => o.id === "keep" && o.effect === "decline")) return null;
          held.set(request.id, { request, chat: chat.id, approved: false, spent: false });
          return { id: request.id, revision: request.revision };
        } catch {
          return null;
        }
      }),

    // Step 2: only an ask step 1 opened, at the revision the person saw; the answer must be the owner's, for it, naming the option pressed.
    async decideChatRemoval(ask, approve) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision) return { ok: false, code: "approval_required" };
      const got = await call(api, shop, "POST /v1/web/chat/threads/removal/decision", { approval: ask.id, seenRevision: ask.revision, approve }, (body) => {
        try {
          const decision = isRecord(body) ? decodeDecision(body.decision) : null;
          if (!decision || decision.requestId !== ask.id || decision.seenRevision !== ask.revision || decision.role !== "owner" || !decision.decidedBy) return null;
          return decision.optionId === (approve ? "remove" : "keep") ? approve : null;
        } catch {
          return null;
        }
      });
      if (!got.ok) return got;
      mine.approved = approve;
      return { ok: true, value: null };
    },

    // Step 3: never without step 2's yes for this very ask and chat, and not after it ran out or was used.
    async removeChat(chat, ask) {
      const mine = held.get(ask.id);
      if (!mine || mine.chat !== chat.id || !mine.approved) return { ok: false, code: "approval_required" };
      if (mine.spent) return { ok: false, code: "approval_consumed" };
      if (mine.request.expiresAt !== undefined && mine.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      const got = await call(api, shop, "POST /v1/web/chat/threads/remove", { id: chat.id, approval: ask.id }, (body) => (isRecord(body) && body.id === chat.id ? chat.id : null));
      if (!got.ok) return got;
      mine.spent = true;
      held.delete(ask.id);
      return { ok: true, value: null };
    },

    pending: () => heldDeletion,

    async deleteAccount(confirmation) {
      let answer;
      try {
        answer = await api.webAccountDeletion(confirmation);
      } catch {
        // No answer may still have been a deletion that began, so the same confirmation is the one to finish it with.
        heldDeletion = confirmation;
        return { ok: false, code: "network" };
      }
      const code = isRecord(answer.body) ? text(answer.body.error) : null;
      if (answer.status === 200 && isRecord(answer.body) && answer.body.deleted === true) {
        heldDeletion = null;
        options.onDeleted();
        return { ok: true, value: null };
      }
      if (answer.status === 500 && code === "deletion_incomplete") {
        heldDeletion = confirmation;
        return { ok: false, code };
      }
      // Signed out part way (the sign-in ended late in the wipe), or another press still running: what is held stays, to be sent
      // again unchanged after signing in. Any other refusal means the confirmation itself was refused, so it is let go.
      if (code === "signed_out" || code === "deletion_running" || answer.status === 401) return { ok: false, code: code ?? "signed_out" };
      // Held up (the account's store was busy, or too many presses): nothing was said about the confirmation, and an earlier
      // stopped deletion still needs exactly it, so what is held stays and nothing is held that was not before.
      if (answer.status === 503 || answer.status === 429 || code === "account_unavailable" || code === "rate_limited") {
        return { ok: false, code: code ?? (answer.status === 429 ? "rate_limited" : "account_unavailable") };
      }
      heldDeletion = null;
      return { ok: false, code: code ?? "bad_response" };
    },
  };
}

/** Data controls for a person who owns no workspace now, only to finish an account deletion that stopped part way (the stopped
 *  deletion already removed the workspaces). It carries no workspace, so export and chats are refused here and the page does not
 *  draw them; the retry sends exactly the confirmation held. */
export function accountOnlyDataApi(api: PilotApi, options: DataOptions): DataApi {
  const refused = () => Promise.resolve({ ok: false as const, code: "no_workspace" });
  return { ...dataApi(api, "", [], options), accountOnly: true, exportData: refused, chats: refused, openChatRemoval: refused, decideChatRemoval: refused, removeChat: refused };
}
