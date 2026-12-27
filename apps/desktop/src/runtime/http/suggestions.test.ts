import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import { UNKEPT_LINE } from "../../threads/types";
import { UNCONFIRMED } from "../opError";
import { OFF_MS } from "./chatAsk";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";
import {
  CHAT_SUGGESTIONS_ACCEPT_PATH,
  CHAT_SUGGESTIONS_DISMISS_PATH,
  CHAT_SUGGESTIONS_PATH,
  decodeSuggestion,
  suggestionHandlers,
} from "./suggestions";

beforeEach(() => setLang("en"));

const ok = (json: unknown): ShopAnswer => ({ kind: "ok", status: 200, json });

function harness(role: "owner" | "helper" = "owner", shop = "pilot:northlight") {
  let clock = 1_766_200_000_000;
  let liveOk = true;
  const forgets: (() => void)[] = [];
  const reads: { shop: string | null; path: string }[] = [];
  const writes: { shop: string | null; path: string; body: unknown }[] = [];
  const remembered: { shop: string; thread: unknown }[] = [];
  let nextRead: ShopAnswer | (() => Promise<ShopAnswer>) = ok({ suggestion: null });
  let nextWrite: ShopAnswer | (() => Promise<ShopAnswer>) = ok({ ok: true });
  let acceptedCount = 0;

  const link: OwnerLink = {
    live: () => {
      if (!liveOk) throw new Error("offline");
    },
    viewed: async () => ({ shop, role }),
    roleAt: (id) => (id === shop ? role : undefined),
    inShops: () => true,
    read: async (s, path) => {
      reads.push({ shop: s, path });
      return typeof nextRead === "function" ? nextRead() : nextRead;
    },
    write: async (s, path, body) => {
      writes.push({ shop: s, path, body });
      return typeof nextWrite === "function" ? nextWrite() : nextWrite;
    },
    put: async () => ok({}),
    writeOnce: async () => ok({}),
    writeVia: async () => ok({}),
    departed: () => {
      throw new Error("departed");
    },
  };

  const ops = suggestionHandlers(link, {
    now: () => clock,
    called: (_s, member) => member.slice(0, 1).toUpperCase() + member.slice(1),
    accepted: () => {
      acceptedCount += 1;
    },
    rememberThread: (s, thread) => {
      remembered.push({ shop: s, thread });
      const id = thread && typeof thread === "object" && "id" in thread ? String(thread.id) : null;
      return id;
    },
    onForget: (fn) => forgets.push(fn),
  });

  return {
    ops,
    reads,
    writes,
    remembered,
    setRead: (a: ShopAnswer | (() => Promise<ShopAnswer>)) => {
      nextRead = a;
    },
    setWrite: (a: ShopAnswer | (() => Promise<ShopAnswer>)) => {
      nextWrite = a;
    },
    setLive: (isLive: boolean) => {
      liveOk = isLive;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    forget: () => {
      for (const fn of forgets) fn();
    },
    acceptedCount: () => acceptedCount,
  };
}

describe("decodeSuggestion", () => {
  it("decodes valid seasonal, yesterday sales, and waiting customer suggestions", () => {
    expect(
      decodeSuggestion({
        suggestion: {
          key: "season:new_year:2027",
          reason: "upcoming_date",
          event: "new_year",
          daysUntil: 12,
          job: { kind: "post", member: "pim" },
        },
      }),
    ).toEqual({
      key: "season:new_year:2027",
      reason: "upcoming_date",
      event: "new_year",
      daysUntil: 12,
      job: { kind: "post", member: "pim" },
    });

    expect(
      decodeSuggestion({
        suggestion: {
          key: "daily_summary:2026-12-19",
          reason: "yesterday_sales",
          day: "2026-12-19",
          job: { kind: "daily_summary", member: "ton" },
        },
      }),
    ).toEqual({
      key: "daily_summary:2026-12-19",
      reason: "yesterday_sales",
      day: "2026-12-19",
      job: { kind: "daily_summary", member: "ton" },
    });

    expect(
      decodeSuggestion({
        suggestion: {
          key: "reply:msg-1",
          reason: "waiting_customer",
          waitingCount: 2,
          customerName: "Khun Ploy",
          job: { kind: "reply", member: "nam" },
        },
      }),
    ).toEqual({
      key: "reply:msg-1",
      reason: "waiting_customer",
      waitingCount: 2,
      customerName: "Khun Ploy",
      job: { kind: "reply", member: "nam" },
    });
  });

  it("rejects books_sheet, unknown events, malformed keys, and invalid shapes", () => {
    expect(decodeSuggestion({ suggestion: null })).toBeNull();
    expect(
      decodeSuggestion({
        suggestion: {
          key: "books:2026-12",
          reason: "yesterday_sales",
          day: "2026-12-19",
          job: { kind: "books_sheet", member: "ton" },
        },
      }),
    ).toBeNull();
    expect(
      decodeSuggestion({
        suggestion: {
          key: "season:unknown:2027",
          reason: "upcoming_date",
          event: "halloween",
          daysUntil: 5,
          job: { kind: "post", member: "pim" },
        },
      }),
    ).toBeNull();
    expect(
      decodeSuggestion({
        suggestion: {
          key: "bad key with spaces",
          reason: "waiting_customer",
          waitingCount: 1,
          job: { kind: "reply", member: "nam" },
        },
      }),
    ).toBeNull();
  });
});

describe("suggestionHandlers (Connected runtime)", () => {
  it("never calls the API for helpers, backs off when chatJobs is off, resets on sign-out, and ignores a late 403 from a prior session", async () => {
    const helper = harness("helper");
    expect(await helper.ops["chat.suggestion"]({})).toEqual({ shop: "pilot:northlight", suggestion: null });
    expect(helper.reads).toEqual([]);
    await expect(helper.ops["chat.suggestion.dismiss"]({ shop: "pilot:northlight", key: "reply:m1" })).rejects.toMatchObject({ code: "owner_only" });

    const owner = harness("owner");
    owner.setRead({ kind: "refused", status: 403, code: "feature_disabled", json: { error: "feature_disabled", feature: "chatJobs" } });
    expect(await owner.ops["chat.suggestion"]({ shop: "pilot:northlight" })).toEqual({ shop: "pilot:northlight", suggestion: null });
    expect(owner.reads).toHaveLength(1);
    expect(owner.reads[0]?.path).toBe(CHAT_SUGGESTIONS_PATH);

    // Within OFF_MS, does not spam GET.
    expect(await owner.ops["chat.suggestion"]({ shop: "pilot:northlight" })).toEqual({ shop: "pilot:northlight", suggestion: null });
    expect(owner.reads).toHaveLength(1);

    // Sign-out clears backoff immediately.
    owner.forget();
    // Late 403 from a read started BEFORE sign-out must NOT silence the next session.
    let resolveLate!: (a: ShopAnswer) => void;
    owner.setRead(() => new Promise<ShopAnswer>((r) => { resolveLate = r; }));
    const inFlight = owner.ops["chat.suggestion"]({ shop: "pilot:northlight" });
    await Promise.resolve();
    owner.forget();
    resolveLate({ kind: "refused", status: 403, code: "feature_disabled", json: { error: "feature_disabled", feature: "chatJobs" } });
    await inFlight;

    // Late 403 from a write started BEFORE sign-out must NOT silence the next session either.
    let resolveLateWrite!: (a: ShopAnswer) => void;
    owner.setWrite(() => new Promise<ShopAnswer>((r) => { resolveLateWrite = r; }));
    const inFlightWrite = owner.ops["chat.suggestion.dismiss"]({ shop: "pilot:northlight", key: "reply:m1" });
    await Promise.resolve();
    owner.forget();
    resolveLateWrite({ kind: "refused", status: 403, code: "feature_disabled", json: { error: "feature_disabled", feature: "chatJobs" } });
    await expect(inFlightWrite).rejects.toMatchObject({ code: "feature_disabled" });

    owner.setRead(
      ok({
        suggestion: {
          key: "season:new_year:2027",
          reason: "upcoming_date",
          event: "new_year",
          daysUntil: 10,
          job: { kind: "post", member: "pim" },
        },
      }),
    );
    const res = await owner.ops["chat.suggestion"]({ shop: "pilot:northlight" });
    expect(res.suggestion?.key).toBe("season:new_year:2027");

    // Advance past OFF_MS also re-reads after another backoff.
    owner.setRead({ kind: "refused", status: 404, code: "not_found", json: { error: "not_found" } });
    await owner.ops["chat.suggestion"]({ shop: "pilot:northlight" });
    const countBefore = owner.reads.length;
    owner.advance(OFF_MS + 1);
    await owner.ops["chat.suggestion"]({ shop: "pilot:northlight" });
    expect(owner.reads.length).toBe(countBefore + 1);
  });

  it("dismisses with exact { key, expectedShop }, accepts with ONLY { key, requestId, expectedShop }, and registers the created task chat", async () => {
    const owner = harness("owner");
    owner.setWrite(ok({ ok: true, key: "reply:m1" }));
    expect(await owner.ops["chat.suggestion.dismiss"]({ shop: "pilot:northlight", key: "reply:m1" })).toEqual({ ok: true, key: "reply:m1" });
    expect(owner.writes[0]).toEqual({
      shop: "pilot:northlight",
      path: CHAT_SUGGESTIONS_DISMISS_PATH,
      body: { key: "reply:m1", expectedShop: "pilot:northlight" },
    });

    owner.setWrite(
      ok({
        job: { kind: "post", member: "pim" },
        taskId: "worker-task-1",
        thread: { id: "t-sug-1", title: "New Year 2027 post", messageCount: 2, createdAt: "2026-12-20T03:00:00.000Z", updatedAt: "2026-12-20T03:00:01.000Z" },
        message: { id: "m-1", text: "New Year 2027 post", at: "2026-12-20T03:00:00.000Z" },
        answer: { id: "m-2", text: "", at: "2026-12-20T03:00:01.000Z" },
      }),
    );
    const acc = await owner.ops["chat.suggestion.accept"]({
      shop: "pilot:northlight",
      key: "season:new_year:2027",
      request_id: "sug-req-1",
    });
    expect(owner.writes[1]).toEqual({
      shop: "pilot:northlight",
      path: CHAT_SUGGESTIONS_ACCEPT_PATH,
      body: { key: "season:new_year:2027", requestId: "sug-req-1", expectedShop: "pilot:northlight" },
    });
    expect(owner.acceptedCount()).toBe(1);
    expect(owner.remembered).toHaveLength(1);
    expect(acc.task_id).toBe("worker-task-1");
    expect(acc.thread_id).toBe("t-sug-1");
    expect(acc.user?.id).toBe("t-sug-1/m-1");
    expect(acc.given?.line.id).toBe("t-sug-1/m-2");
    expect(acc.given?.line.given).toEqual({ kind: "post", member: "pim" });

    // Unkept fallback still reports the started task honestly with askNotKept note and no thread_id.
    owner.setWrite(
      ok({
        job: { kind: "daily_summary", member: "ton" },
        taskId: "worker-task-2",
        notKept: "threads_full",
      }),
    );
    const unkept = await owner.ops["chat.suggestion.accept"]({
      shop: "pilot:northlight",
      key: "daily_summary:2026-12-19",
      request_id: "sug-req-2",
    });
    expect(unkept.thread_id).toBeUndefined();
    expect(unkept.given?.line.id).toBe(`${UNKEPT_LINE}worker-task-2`);
    expect(unkept.given?.note).toBeTruthy();
  });

  it("distinguishes definite pre-start 503 refusals from UNCONFIRMED and maps accept refusals honestly", async () => {
    const owner = harness("owner");
    owner.setWrite({ kind: "refused", status: 409, code: "team_paused", json: { error: "team_paused", job: { kind: "post", member: "pim" } } });
    await expect(
      owner.ops["chat.suggestion.accept"]({ shop: "pilot:northlight", key: "season:new_year:2027", request_id: "sug-req-1" }),
    ).rejects.toMatchObject({ code: "team_paused" });

    owner.setWrite({ kind: "refused", status: 409, code: "member_paused", json: { error: "member_paused", job: { kind: "post", member: "pim" } } });
    await expect(
      owner.ops["chat.suggestion.accept"]({ shop: "pilot:northlight", key: "season:new_year:2027", request_id: "sug-req-1" }),
    ).rejects.toMatchObject({ code: "member_paused" });

    owner.setWrite({ kind: "refused", status: 409, code: "suggestion_stale", json: { error: "suggestion_stale" } });
    await expect(
      owner.ops["chat.suggestion.accept"]({ shop: "pilot:northlight", key: "season:new_year:2027", request_id: "sug-req-1" }),
    ).rejects.toMatchObject({ code: "suggestion_stale" });

    // Definite pre-start 503 (`suggestions_unavailable`) must NOT report UNCONFIRMED!
    owner.setWrite({ kind: "unavailable", status: 503, code: "suggestions_unavailable" });
    await expect(
      owner.ops["chat.suggestion.accept"]({ shop: "pilot:northlight", key: "season:new_year:2027", request_id: "sug-req-1" }),
    ).rejects.toMatchObject({ code: "suggestions_unavailable" });

    // Lost reply after leaving -> UNCONFIRMED so UI never pretends nothing started.
    owner.setWrite({ kind: "offline" });
    await expect(
      owner.ops["chat.suggestion.accept"]({ shop: "pilot:northlight", key: "season:new_year:2027", request_id: "sug-req-1" }),
    ).rejects.toMatchObject({ code: UNCONFIRMED });

    // 503 start_unconfirmed -> UNCONFIRMED.
    owner.setWrite({ kind: "unavailable", status: 503, code: "start_unconfirmed" });
    await expect(
      owner.ops["chat.suggestion.accept"]({ shop: "pilot:northlight", key: "season:new_year:2027", request_id: "sug-req-1" }),
    ).rejects.toMatchObject({ code: UNCONFIRMED });

    // Showing offline cache -> read quietly returns null.
    owner.setLive(false);
    expect(await owner.ops["chat.suggestion"]({ shop: "pilot:northlight" })).toEqual({ shop: null, suggestion: null });
    vi.restoreAllMocks();
  });
});
