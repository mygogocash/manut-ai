import { decodeRecord, encodeRecord, encodeStanding, InMemoryApprovalStore, requestStanding, type ApprovalKind, type ApprovalOption, type DecideResult, type Role } from "@manut/approval-core";
import { foldQuery, readLimit, SEARCH_QUERY_CHARS, snippetOf } from "@manut/machine-client";
import { maskSecrets } from "@manut/mask-secrets";
import { practiceCompanion, type PracticeCompanion } from "./practiceCompanion";
import { practiceControls } from "./practiceControls";
import type { WebAnswer, WebApprovalsState, WebDecision, WebPassOn, WebSearchInput, WebSearchScope, WebShop, WebShopCall } from "./types";

/// The owner's web app in practice mode (src/app; docs/web-app.md): the shops a practice sign-in is in, and each shop's
/// requests as approval-core records in approval-core's own in-memory store, so a decision here is settled or refused by
/// the same rules as the API's: who may decide which kind, once, at the revision seen, before it expires. Answers are the
/// web routes' (docs/pilot-api.md, "The web app's session"): a listing as `GET /v1/approvals` answers it, a decision as
/// `POST /v1/approvals/{requestId}/decision` does.
///
/// A practice sign-in owns Northlight Studio, the console's sample shop, as Fon, and helps at Noi Photography, the join page's
/// demo shop, as Noi. Northlight Studio waits for two LINE replies (LINE accepts the first and refuses the second) and Ton's
/// books for October; Noi Photography for a reply whose send nobody can confirm, a reply its owner Lek answers from LINE
/// a moment before Noi does, and its own books, which wait for Lek. Each shop also has two requests answered lately: one a
/// helper decided, one that nobody answered in time. No payment or post is asked for, since both are parked.
///
/// Everything lives in this object, made at each practice sign-in, and nothing reaches the browser's storage.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/// The options every request offers, as the API's task object offers them (`JOB_REQUEST_OPTIONS`).
const OPTIONS: readonly ApprovalOption[] = [
  { id: "approve", label: "Approve", effect: "approve" },
  { id: "decline", label: "Decline", effect: "decline" },
];

/// Where an approved request's send stands after it, as the decision route's `action` says it.
type Send = "confirmed" | "failed" | "unknown";

type Sample = {
  id: string;
  kind: ApprovalKind;
  detail: Record<string, unknown>;
  /// Minutes before the sign-in that it was asked.
  askedAgo: number;
  /// What an approval's send comes to.
  sends?: Send;
  /// Someone else decides it a moment before the person does: the shop's owner from the LINE link.
  takenFirst?: boolean;
  /// Answered before the sign-in: by a helper, or by nobody in time.
  answered?: "byHelper" | "expired";
};

export const PRACTICE_SHOPS: readonly WebShop[] = [
  { id: "shop_northlight", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "owner-fon", ready: true },
  // The join page's demo shop (`DEMO_JOIN_SHOP` in fake.ts), where the practice person helps.
  { id: "pilot:practice-khao-soi-nimman", name: "Noi Photography", ownerName: "Lek", role: "helper", you: "helper-noi",
    ready: true },
];

const BOT = `U${"b".repeat(32)}`;
const CUSTOMER = `U${"c".repeat(32)}`;

function reply(id: string, text: string): Record<string, unknown> {
  return { actionId: id, operationType: "line.message.push", targetResourceId: BOT, recipient: CUSTOMER, text,
    payloadHash: "practice" };
}

/// Ton's books for a month as the owner's request names them, with the control plane's own sentence (books-detail.ts).
function books(id: string, title: string): Record<string, unknown> {
  return {
    actionId: id,
    operationType: "google.sheets.append",
    sheet: { id: "practice-sheet", title, tab: "Books" },
    month: "2026-10",
    rows: 47,
    totals: { sales: "฿48,250", salesCount: 41, refunds: "฿350", refundsCount: 1, expenses: "฿6,120", expensesCount: 5,
      net: "฿47,900" },
    flags: 1,
    lines: [],
    text: `Append the books for 2026-10 to the Google Sheet ${JSON.stringify(title)}, tab "Books": a header row, then 47 rows. ` +
      "Sales ฿48,250 (41 entries), refunds ฿350 (1), expenses ฿6,120 (5), net sales ฿47,900. Ton flagged 1 entry for you to check.",
    payloadHash: "practice",
  };
}

/// Ton's books as a helper is shown them (books-detail.ts, `helperBooksDetail`): that they wait, and nothing of the sales.
function helperBooks(id: string): Record<string, unknown> {
  return { actionId: id, operationType: "google.sheets.append", month: "2026-10", sheet: { title: "Manut AI books: Noi Photography" },
    ownerOnly: true, text: "Ton asks to append the books for 2026-10 to the owner's Google Sheet. Only the owner sees the books " +
      "and can approve it." };
}

const SAMPLES: Readonly<Record<string, readonly Sample[]>> = {
  shop_northlight: [
    { id: "practice-bm-late", kind: "reply", askedAgo: 25, sends: "confirmed",
      detail: reply("practice-bm-late", "ขออภัยที่ส่งงานล่าช้านะคะ ตอนนี้ไฟล์พร้อมแล้ว คาดว่าจะส่งให้ภายในวันอังคารค่ะ") },
    { id: "practice-bm-free", kind: "reply", askedAgo: 12, sends: "failed",
      detail: reply("practice-bm-free", "รอบหน้ามีส่วนลด 10% เมื่อจ้างงานต่อเนื่องนะคะ") },
    { id: "practice-bm-books", kind: "command", askedAgo: 4, sends: "confirmed",
      detail: books("practice-bm-books", "Manut AI books: Northlight Studio") },
    { id: "practice-bm-mint", kind: "reply", askedAgo: 180, answered: "byHelper",
      detail: reply("practice-bm-mint", "ได้ค่ะ เดี๋ยวทีมส่งแบบสีอื่นให้นะคะ") },
    { id: "practice-bm-old", kind: "reply", askedAgo: 30 * 60, answered: "expired",
      detail: reply("practice-bm-old", "คิวงานเต็มชั่วคราวค่ะ") },
  ],
  "pilot:practice-khao-soi-nimman": [
    { id: "practice-ksn-hours", kind: "reply", askedAgo: 18, sends: "unknown",
      detail: reply("practice-ksn-hours", "พรุ่งนี้สตูดิโอเปิด 10 โมงค่ะ") },
    { id: "practice-ksn-taken", kind: "reply", askedAgo: 9, sends: "confirmed", takenFirst: true,
      detail: reply("practice-ksn-taken", "รับจองคิวถ่ายภาพ 19:00 ค่ะ") },
    { id: "practice-ksn-books", kind: "command", askedAgo: 6, sends: "confirmed", detail: helperBooks("practice-ksn-books") },
    { id: "practice-ksn-mint", kind: "reply", askedAgo: 240, answered: "byHelper",
      detail: reply("practice-ksn-mint", "มีแพ็กเกจถ่ายภาพครอบครัวค่ะ") },
  ],
};

/// The same statuses the API's decision route answers approval-core's refusals with (approvals.ts, `REFUSAL_STATUS`).
const REFUSAL_STATUS: Readonly<Record<string, number>> = {
  not_found: 404,
  already_decided: 409,
  not_permitted: 403,
  superseded: 409,
  expired: 410,
  changed: 409,
  not_offered: 400,
};

export type PracticeOwner = {
  approvals(shop: string, state: WebApprovalsState): Promise<WebAnswer>;
  decide(input: WebDecision): Promise<WebAnswer>;
  /// The Scheduled, Customize, Budget, Sites and Data routes (practiceControls.ts, practiceSites.ts).
  shop(call: WebShopCall): Promise<WebAnswer>;
  /// `POST /v1/web/account/deletion` (item 344b), checked as the API checks it: `owned` names exactly the workspaces owned, each by
  /// its name (outer spaces and how an accent was typed aside). A yes ends the practice sign-in; nothing else is touched.
  deleteAccount(owned: unknown): Promise<WebAnswer>;
  /// A helper passing a request on to the owner, as `POST /v1/approvals/{requestId}/pass-on` answers it.
  passOn(input: WebPassOn): Promise<WebAnswer>;
  /// The owned shop's lifelong conversation with Manut (item 342; practiceCompanion.ts).
  companion: PracticeCompanion;
  /// Manut's updates for a shop, as `GET /v1/web/feed` answers them (item 350a): the owned shop's has this morning's daily
  /// summary, written two hours before the sign-in, which says it is practice; a helper's has none, as on the API.
  feed(shop: string): Promise<WebAnswer>;
  /// Full-text search over the practice world, matching `POST /v1/web/search`'s role rules, masking and ordering (item 348c).
  search(input: WebSearchInput): Promise<WebAnswer>;
};

/// The account deletion's check of `{ owned }` against the workspaces a person owns (docs/pilot-api.md, "Deleting your own account").
export function checkOwned(shops: readonly WebShop[], owned: unknown): WebAnswer {
  const mine = shops.filter((one) => one.role === "owner");
  const entries = Array.isArray(owned) ? owned : null;
  if (!entries || !entries.every((e) => typeof e === "object" && e !== null && Object.keys(e).sort().join() === "name,shop" && typeof e.shop === "string" && typeof e.name === "string")) {
    return { status: 400, body: { error: "invalid_request" } };
  }
  const named = entries as { shop: string; name: string }[];
  const same = named.length === mine.length && mine.every((one) => named.filter((e) => e.shop === one.id).length === 1);
  if (!same) return { status: 409, body: { error: "owned_changed", owned: mine.map((one) => ({ id: one.id, name: one.name })) } };
  const plain = (text: string) => text.trim().normalize("NFC");
  const wrong = named.find((e) => plain(e.name) !== plain(mine.find((one) => one.id === e.shop)?.name ?? ""));
  if (wrong) return { status: 409, body: { error: "name_mismatch", shop: wrong.shop } };
  return {
    status: 200,
    body: { deleted: true, shops: mine.map((one) => ({ id: one.id, name: one.name })), left: shops.filter((one) => one.role !== "owner").map((one) => ({ id: one.id, name: one.name })) },
  };
}

/// A practice world as it stands at a sign-in at `now()`.
export async function practiceOwner(now: () => number): Promise<PracticeOwner> {
  let skew = 0;
  const clock = () => now() + skew;
  const stores = new Map<string, InMemoryApprovalStore>();
  /// Where each approved request's send stands, as the action's state after a decision.
  const actions = new Map<string, string>();
  const signedInAt = now();
  const controls = practiceControls(PRACTICE_SHOPS, clock);
  /// The notes a helper passed on, by `<shop>/<request>`, shown with the request as the API's listing shows `passedOn`.
  const passed = new Map<string, { by: string; name: string; note: string; at: string }>();

  for (const shop of PRACTICE_SHOPS) {
    const store = new InMemoryApprovalStore({ now: clock });
    stores.set(shop.id, store);
    for (const sample of SAMPLES[shop.id] ?? []) {
      skew = -sample.askedAgo * MINUTE;
      // Every request waits 24 hours, as a reply's link does; the one nobody answered ran out an hour after it was asked.
      const expiresAt = signedInAt - sample.askedAgo * MINUTE + (sample.answered === "expired" ? HOUR : 24 * HOUR);
      await store.open({ id: sample.id, kind: sample.kind, options: OPTIONS, expiresAt, detail: sample.detail });
      if (sample.answered === "byHelper") {
        skew = -(sample.askedAgo - 7) * MINUTE;
        await store.decide({ requestId: sample.id, optionId: "approve", seenRevision: 1, decidedBy: "helper-mint",
          role: "helper" }, { running: {} });
        actions.set(sample.id, "confirmed");
      }
    }
  }
  skew = 0;

  function sampleOf(shop: string, id: string): Sample | undefined {
    return SAMPLES[shop]?.find((sample) => sample.id === id);
  }

  const companion = practiceCompanion(now, PRACTICE_SHOPS);

  return {
    async approvals(shop, state) {
      const store = stores.get(shop);
      if (!store) return { status: 401, body: { error: "session_ended", shop } };
      const listed: { taskId: string; record: unknown; standing: unknown }[] = [];
      for (const sample of SAMPLES[shop] ?? []) {
        const record = await store.get(sample.id);
        if (!record) continue;
        const standing = requestStanding(record, { seenRevision: record.request.revision, running: {}, now: clock() });
        if ((standing.state === "open") !== (state === "open")) continue;
        listed.push({ taskId: `practice-task-${shop}`, record: encodeRecord(decodeRecord(record)), standing: encodeStanding(standing),
          createdAt: record.request.createdAt } as never);
      }
      // Newest asked first, as the API lists them.
      const sorted = listed.sort((a, b) => order(b) - order(a)).map(({ taskId, record, standing }) => {
        const id = (record as { request: { id: string } }).request.id;
        const note = passed.get(`${shop}/${id}`);
        return { taskId, record, standing, ...(note ? { passedOn: note } : {}) };
      });
      return { status: 200, body: { state, approvals: sorted } };
    },

    shop: (call) => controls(call),

    deleteAccount: async (owned) => checkOwned(PRACTICE_SHOPS, owned),

    async decide(input) {
      const store = stores.get(input.shop);
      const shop = PRACTICE_SHOPS.find((one) => one.id === input.shop);
      if (!store || !shop?.you) return { status: 401, body: { error: "session_ended", shop: input.shop } };
      const sample = sampleOf(input.shop, input.requestId);
      const role: Role = shop.role;
      if (sample?.takenFirst) {
        // The shop's owner answers from the LINE link a moment before: the store settles theirs first, so the person's
        // own answer is approval-core's `already_decided`, naming the link.
        const first = await store.decide({ requestId: sample.id, optionId: "approve", seenRevision: input.seenRevision,
          decidedBy: "owner-link", role: "owner" }, { running: {} });
        if (first.ok) actions.set(sample.id, sample.sends ?? "confirmed");
      }
      const result: DecideResult = await store.decide({ requestId: input.requestId, optionId: input.optionId,
        seenRevision: input.seenRevision, decidedBy: shop.you, role }, { running: {} });
      if (result.ok) {
        const approved = input.optionId === "approve";
        const action = approved ? (sample?.sends ?? "confirmed") : "rejected";
        actions.set(input.requestId, action);
        return { status: 200, body: { result, action } };
      }
      const action = actions.get(input.requestId) ?? "proposed";
      return { status: REFUSAL_STATUS[result.refused] ?? 409, body: { error: result.refused, result, action } };
    },

    // As the API's pass-on route (docs/pilot-api.md, "A helper's own routes"): a helper only, a request the shop holds and
    // the helper may not decide, and a note of 1 to 500 characters. It decides nothing: the request keeps waiting.
    async passOn(input) {
      const store = stores.get(input.shop);
      const shop = PRACTICE_SHOPS.find((one) => one.id === input.shop);
      if (!store || !shop?.you) return { status: 401, body: { error: "session_ended", shop: input.shop } };
      if (shop.role !== "helper") return { status: 403, body: { error: "not_a_helper" } };
      const note = input.note.trim();
      if (note === "" || [...note].length > 500) return { status: 400, body: { error: "bad_note" } };
      const record = await store.get(input.requestId);
      if (!record) return { status: 404, body: { error: "not_found" } };
      if (record.request.kind === "reply" || record.request.kind === "message") return { status: 409, body: { error: "decide_yourself" } };
      // As the real route: a request passes on once, the first note stays, and a second pass is refused unchanged.
      if (passed.has(`${input.shop}/${input.requestId}`)) return { status: 409, body: { error: "already_passed" } };
      const at = new Date(clock()).toISOString();
      passed.set(`${input.shop}/${input.requestId}`, { by: shop.you, name: "Noi", note, at });
      return { status: 200, body: { passedOn: { requestId: input.requestId, kind: record.request.kind, by: shop.you, note, at } } };
    },

    companion,

    feed: async (shop) => {
      const one = PRACTICE_SHOPS.find((known) => known.id === shop);
      if (!one?.you) return { status: 403, body: { error: "not_a_member" } };
      const at = (minutesAgo: number) => new Date(signedInAt - minutesAgo * MINUTE).toISOString();
      const posts: Record<string, unknown>[] = [
        { id: `practice-feed-${shop}-job`, kind: "job.done", member: "nam", at: at(40), opens: { task: "practice-task" }, params: { taskId: "practice-task" } },
      ];
      if (one.role === "owner") {
        // The summary is older than the job, so it follows it: the feed is newest first.
        posts.push({
          id: `practice-feed-${shop}-summary`, kind: "summary", member: "manut", at: at(120), opens: { page: "team" },
          params: { day: new Date(signedInAt - 24 * HOUR).toISOString().slice(0, 10) },
          text: "Practice summary: yesterday Nam answered 6 customer questions and Pim drafted one post. Two requests wait for you.",
        });
      }
      return { status: 200, body: { posts, next: null } };
    },

    async search(input) {
      const shop = PRACTICE_SHOPS.find((one) => one.id === input.shop);
      const store = stores.get(input.shop);
      if (!shop?.you || !store) return { status: 401, body: { error: "session_ended", shop: input.shop } };
      if (typeof input.q !== "string") return { status: 400, body: { error: "invalid_request" } };
      const trimmed = input.q.trim();
      if ([...trimmed].length > SEARCH_QUERY_CHARS) return { status: 400, body: { error: "query_too_long", maxChars: SEARCH_QUERY_CHARS } };
      const needle = foldQuery(trimmed);
      if (needle === "") return { status: 400, body: { error: "invalid_query" } };
      const scopeValue = input.scope ?? "all";
      if (!PRACTICE_SEARCH_SCOPES.includes(scopeValue)) return { status: 400, body: { error: "invalid_scope" } };
      const scope: WebSearchScope = scopeValue;
      const limit = readLimit(input.limit);
      if (limit === null) return { status: 400, body: { error: "invalid_limit" } };
      if (shop.role === "helper" && scope !== "all" && scope !== "approvals") return { status: 403, body: { error: "owner_only" } };

      const wants = (one: WebSearchScope) => scope === "all" || scope === one;
      const owner = shop.role === "owner";
      type FoundHit = { kind: "approval" | "thread" | "message" | "routine" | "fact"; id: string; opens: Record<string, unknown>; atMs: number; snippet: string };
      const approvalHits: FoundHit[] = [];
      const restHits: FoundHit[] = [];

      if (wants("approvals")) {
        for (const sample of SAMPLES[shop.id] ?? []) {
          const record = await store.get(sample.id);
          if (!record) continue;
          const standing = requestStanding(record, { seenRevision: record.request.revision, running: {}, now: clock() });
          if (standing.state !== "open") continue;
          const note = passed.get(`${shop.id}/${sample.id}`)?.note;
          const words = [...practiceDetailWords(record.request.detail), ...(note ? [note] : [])];
          const snippet = firstPracticeSnippet(words, needle);
          if (snippet === null) continue;
          approvalHits.push({
            kind: "approval",
            id: record.request.id,
            opens: { kind: "approval", taskId: `practice-task-${shop.id}`, requestId: record.request.id },
            atMs: record.request.createdAt,
            snippet,
          });
        }
      }

      if (owner && wants("chat")) {
        for (const segment of companion.entries(shop.id)) {
          const titleSnippet = snippetOf(segment.title, needle, maskSecrets);
          if (titleSnippet !== null) {
            restHits.push({
              kind: "thread",
              id: segment.id,
              opens: { kind: "thread", threadId: segment.id },
              atMs: segment.updatedAt,
              snippet: titleSnippet,
            });
          }
          for (const msg of segment.messages) {
            const snippet = firstPracticeSnippet(msg.fileName ? [msg.text, msg.fileName] : [msg.text], needle);
            if (snippet === null) continue;
            restHits.push({
              kind: "message",
              id: `${segment.id}/${msg.id}`,
              opens: { kind: "thread", threadId: segment.id, messageId: msg.id },
              atMs: msg.at,
              snippet,
            });
          }
        }
      }

      if (owner && wants("routines")) {
        const res = await controls({ shop: shop.id, route: "GET /v1/web/routines" });
        const list = res.status === 200 && typeof res.body === "object" && res.body !== null && Array.isArray((res.body as { routines?: unknown }).routines)
          ? ((res.body as { routines: { id: string; name: string; createdAt: string }[] }).routines)
          : [];
        for (const routine of list) {
          const snippet = snippetOf(routine.name, needle, maskSecrets);
          if (snippet === null) continue;
          const atMs = Date.parse(routine.createdAt);
          restHits.push({
            kind: "routine",
            id: routine.id,
            opens: { kind: "routine", routineId: routine.id },
            atMs: Number.isFinite(atMs) ? atMs : 0,
            snippet,
          });
        }
      }

      if (owner && wants("memory")) {
        const res = await controls({ shop: shop.id, route: "GET /v1/web/memory" });
        const list = res.status === 200 && typeof res.body === "object" && res.body !== null && Array.isArray((res.body as { facts?: unknown }).facts)
          ? ((res.body as { facts: { id: string; text: string; updatedAt: number }[] }).facts)
          : [];
        for (const fact of list) {
          const snippet = snippetOf(fact.text, needle, maskSecrets);
          if (snippet === null) continue;
          restHits.push({
            kind: "fact",
            id: fact.id,
            opens: { kind: "fact", factId: fact.id },
            atMs: fact.updatedAt,
            snippet,
          });
        }
      }

      const newest = (a: FoundHit, b: FoundHit) => b.atMs - a.atMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      const hits = [...approvalHits.sort(newest), ...restHits.sort(newest)]
        .slice(0, limit)
        .map(({ atMs, ...hit }) => ({ ...hit, at: new Date(atMs).toISOString() }));
      return { status: 200, body: { hits, partial: false } };
    },
  };
}

const PRACTICE_SEARCH_SCOPES: readonly WebSearchScope[] = ["all", "approvals", "chat", "routines", "memory"];
const OPAQUE_DETAIL_FIELD = /(?:^id$|Id$|^hash$|Hash$|^operationType$|^recipient$|^url$)/;
const PRACTICE_DETAIL_FIELDS = 64;
const PRACTICE_DETAIL_CHARS = 8_000;

/// Extracts non-opaque string fields from an approval detail, masking each field whole before applying the character budget
/// so a key cut through its middle can never survive unmasked (matching `apps/api/src/search.ts`).
function practiceDetailWords(detail: unknown): string[] {
  const words: string[] = [];
  let chars = 0;
  const walk = (value: unknown, key: string, depth: number) => {
    if (words.length >= PRACTICE_DETAIL_FIELDS || chars >= PRACTICE_DETAIL_CHARS || depth > 6) return;
    if (typeof value === "string") {
      if (OPAQUE_DETAIL_FIELD.test(key) || value.trim() === "") return;
      const kept = maskSecrets(value).slice(0, PRACTICE_DETAIL_CHARS - chars);
      words.push(kept);
      chars += kept.length;
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, key, depth + 1);
    } else if (typeof value === "object" && value !== null) {
      for (const [name, item] of Object.entries(value)) walk(item, name, depth + 1);
    }
  };
  walk(detail, "", 0);
  return words;
}

function firstPracticeSnippet(words: readonly string[], needle: string): string | null {
  for (const text of words) {
    const snippet = snippetOf(text, needle, maskSecrets);
    if (snippet !== null) return snippet;
  }
  return null;
}

function order(entry: unknown): number {
  const at = (entry as { createdAt?: unknown }).createdAt;
  return typeof at === "number" ? at : 0;
}

/// The record a practice request holds now, for tests.
