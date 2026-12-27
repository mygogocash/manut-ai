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
  let nextRead: ShopAnswer = ok({ suggestion: null });
  let nextWrite: ShopAnswer = ok({ ok: true });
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
      return nextRead;
    },
    write: async (s, path, body) => {
      writes.push({ shop: s, path, body });
      return nextWrite;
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
    onForget: (fn) => forgets.push(fn),
  });

  return {
    ops,
    reads,
    writes,
    setRead: (a: ShopAnswer) => {
      nextRead = a;
    },
    setWrite: (a: ShopAnswer) => {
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
  it("never calls the API for helpers, backs off when chatJobs is off, and resets backoff on sign-out", async () => {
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
    expect(owner.reads).toHaveLength(2);
    expect(res.suggestion?.key).toBe("season:new_year:2027");

    // Advance past OFF_MS also re-reads after another backoff.
    owner.setRead({ kind: "refused", status: 404, code: "not_found", json: { error: "not_found" } });
    await owner.ops["chat.suggestion"]({ shop: "pilot:northlight" });
    owner.advance(OFF_MS + 1);
    await owner.ops["chat.suggestion"]({ shop: "pilot:northlight" });
    expect(owner.reads).toHaveLength(4);
  });

  it("dismisses with exact { key, expectedShop } and accepts with ONLY { key, requestId, expectedShop }", async () => {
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
        thread: { id: "t-comp-1" },
        message: { id: "m-1", text: "Prepare a New Year 2027 post", at: "2026-12-20T03:00:00.000Z" },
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
    expect(acc.task_id).toBe("worker-task-1");
    expect(acc.user?.id).toBe("t-comp-1/m-1");
    expect(acc.given?.line.id).toBe("t-comp-1/m-2");
    expect(acc.given?.line.given).toEqual({ kind: "post", member: "pim" });

    // Unkept fallback still reports the started task honestly with askNotKept note.
    owner.setWrite(
      ok({
        job: { kind: "daily_summary", member: "ton" },
        taskId: "worker-task-2",
        notKept: "companion_full",
      }),
    );
    const unkept = await owner.ops["chat.suggestion.accept"]({
      shop: "pilot:northlight",
      key: "daily_summary:2026-12-19",
      request_id: "sug-req-2",
    });
    expect(unkept.given?.line.id).toBe(`${UNKEPT_LINE}worker-task-2`);
    expect(unkept.given?.note).toBeTruthy();
  });

  it("maps accept refusals honestly and reports UNCONFIRMED when the reply was lost after leaving", async () => {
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
