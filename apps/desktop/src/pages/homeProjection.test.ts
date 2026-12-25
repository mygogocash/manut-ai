// Tests for the workspace-keyed Thai-first Home chat projection and HomeView surface (UX H01, #1150).
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { LANGS, setLang, t } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import type { JobRow } from "../runtime/mission";
import type { Ask } from "../state/store";
import type { Chat } from "../state/types";
import type { ThreadRow } from "../threads/types";
import { HomeView } from "./HomePage";
import {
  buildHomeProjection,
  clearKeptHomeSurfaces,
  formatRetainedAge,
  MAX_KEPT_HOME_SHOPS,
  readKeptHomeSurface,
  rememberHomeFocus,
  REPLY_EXCERPT_MAX,
  safeReplyExcerpt,
  shopDisambiguator,
  takeHomeFocus,
  THAI_SURFACE_LABELS,
  type HomeProjectionInput,
} from "./homeProjection";

const NOW = Date.parse("2026-12-22T09:30:00Z");
const noop = () => {};

function makeChat(items: Chat["items"] = []): Chat {
  return {
    items,
    messages: [],
    turn: null,
    lastTurn: null,
    model: "claude",
    provider: "anthropic",
    reasoning: "",
    loaded: true,
    sessionId: null,
    turnSeq: 0,
  };
}

function makeInput(over: Partial<HomeProjectionInput> = {}): HomeProjectionInput {
  return {
    shopId: "shop-a",
    shopName: "ร้านบ้านมะลิ",
    shops: [{ id: "shop-a", name: "ร้านบ้านมะลิ", role: "owner", owner: "Mali" }],
    role: "owner",
    switching: false,
    offline: false,
    refreshFailed: false,
    cachedAt: null,
    nowMs: NOW,
    chats: {},
    threads: {},
    asks: [],
    jobs: [],
    nameOf: (b) => (b === "nam" ? "Nam" : b === "pim" ? "Pim" : "Buddy"),
    primaryStarter: "ช่วยตอบลูกค้าที่รอใน LINE",
    codeReachable: true,
    ...over,
  };
}

afterEach(() => {
  clearKeptHomeSurfaces();
  setLang("en");
});

describe("buildHomeProjection (UX H01, #1150)", () => {
  it("exports Thai-first destination labels without polite particles", () => {
    expect(THAI_SURFACE_LABELS).toEqual({
      chat: "แชต",
      jobs: "งาน",
      results: "ผลงาน",
    });
  });

  it("projects an empty shop with one starter and empty freshness", () => {
    const surface = buildHomeProjection(makeInput());
    expect(surface).not.toBeNull();
    expect(surface!.kind).toBe("empty");
    expect(surface!.scope.status).toBe("empty");
    expect(surface!.scope.shopId).toBe("shop-a");
    expect(surface!.primaryStarter).toBe("ช่วยตอบลูกค้าที่รอใน LINE");
    expect(surface!.currentThread).toBeNull();
    expect(surface!.signedReply).toBeNull();
    expect(surface!.nextAction).toEqual({ kind: "start", target: null });
    expect(surface!.counts).toEqual({ waitingJobs: 0, openDecisions: 0, unreadResults: 0 });
    expect(surface!.codeReachable).toBe(true);
    expect(surface!.retainedAgeAt).toBeNull();
  });

  it("projects a returning shop with current thread, secret-masked signed reply, next action, review route and keyed counts", () => {
    const threads: Record<string, ThreadRow[]> = {
      nam: [
        {
          thread: "t-line-1",
          title: "ลูกค้าถามส่งด่วน",
          cwd: "",
          started_at: Math.floor(NOW / 1000) - 300,
          last: Math.floor(NOW / 1000) - 120,
          running: false,
          needs: true,
          message_count: 2,
        },
      ],
    };
    const chats: Record<string, Chat> = {
      "fold:nam:t-line-1": makeChat([
        {
          kind: "assistant",
          id: "m-2",
          ts: Math.floor(NOW / 1000) - 60,
          text: "พร้อมตอบลูกค้าแล้ว ใช้คีย์ sk-1234567890abcdef1234567890abcdef ไม่ควรหลุดเด็ดขาด",
        },
      ]),
    };
    const asks: Ask[] = [
      {
        bot: "nam",
        ts: Math.floor(NOW / 1000) - 30,
        item: {
          kind: "approval",
          id: "ask-1",
          ts: Math.floor(NOW / 1000) - 30,
          request_id: "req-1",
          title: "Send LINE reply to Khun Ploy",
          command: "line.reply",
          choices: ["once", "deny"],
        },
      },
      // Duplicate ask id on the same bot must not inflate distinct openDecisions count.
      {
        bot: "nam",
        ts: Math.floor(NOW / 1000) - 20,
        item: {
          kind: "approval",
          id: "ask-1",
          ts: Math.floor(NOW / 1000) - 20,
          request_id: "req-1",
          title: "Send LINE reply to Khun Ploy",
          command: "line.reply",
          choices: ["once", "deny"],
        },
      },
    ];
    const jobs: JobRow[] = [
      { id: "job-1", title: "Reply LINE", bot: "nam", stage: "proposed", at: Math.floor(NOW / 1000) - 50 },
      { id: "job-2", title: "Daily report", bot: "pim", stage: "drafted", at: Math.floor(NOW / 1000) - 100 },
      { id: "job-3", title: "Weekly summary", bot: "pim", stage: "sent", at: Math.floor(NOW / 1000) - 200 },
    ];

    const surface = buildHomeProjection(makeInput({ threads, chats, asks, jobs }));
    expect(surface).not.toBeNull();
    expect(surface!.kind).toBe("returning");
    expect(surface!.scope.status).toBe("live");
    expect(surface!.currentThread?.title).toBe("ลูกค้าถามส่งด่วน");
    expect(surface!.currentThread?.target).toEqual({
      shopId: "shop-a",
      chatKey: "fold:nam:t-line-1",
      threadId: "t-line-1",
    });
    expect(surface!.signedReply?.senderName).toBe("Nam");
    expect(surface!.signedReply?.excerpt).not.toContain("sk-1234567890abcdef");
    expect(surface!.nextAction).toEqual({
      kind: "review",
      target: { shopId: "shop-a", chatKey: "nam", anchorId: "ask-1" },
      askId: "ask-1",
    });
    expect(surface!.reviewRoute).toEqual({ waitingCount: 1, hasWaiting: true });
    expect(surface!.counts).toEqual({ waitingJobs: 1, openDecisions: 1, unreadResults: 2 });
  });

  it("keeps two identical shop names isolated and suppresses flashes while switching during a delayed reply", () => {
    const identicalShops: ShopRow[] = [
      { id: "shop-alpha", name: "ร้านบ้านมะลิ", role: "owner", owner: "Mali" },
      { id: "shop-beta", name: "ร้านบ้านมะลิ", role: "helper", owner: "Som" },
    ];
    expect(shopDisambiguator("shop-alpha", "ร้านบ้านมะลิ", identicalShops)).toBe("Mali");
    expect(shopDisambiguator("shop-beta", "ร้านบ้านมะลิ", identicalShops)).toBe("Som");

    // Same owner too falls back to #1 / #2.
    const sameOwner: ShopRow[] = [
      { id: "shop-1", name: "ร้านบ้านมะลิ", role: "owner", owner: "Mali" },
      { id: "shop-2", name: "ร้านบ้านมะลิ", role: "owner", owner: "Mali" },
    ];
    expect(shopDisambiguator("shop-1", "ร้านบ้านมะลิ", sameOwner)).toBe("#1");
    expect(shopDisambiguator("shop-2", "ร้านบ้านมะลิ", sameOwner)).toBe("#2");

    // Populate shop-alpha with returning data.
    const alpha = buildHomeProjection(
      makeInput({
        shopId: "shop-alpha",
        shops: identicalShops,
        chats: {
          nam: makeChat([{ kind: "assistant", id: "a1", ts: Math.floor(NOW / 1000) - 10, text: "ออเดอร์สาขาหลักครบแล้ว" }]),
        },
      }),
    );
    expect(alpha!.kind).toBe("returning");
    expect(alpha!.signedReply?.excerpt).toContain("ออเดอร์สาขาหลักครบแล้ว");

    // Mid-switch returns null so shop-alpha content never flashes into shop-beta.
    const midSwitch = buildHomeProjection(
      makeInput({
        shopId: "shop-beta",
        shops: identicalShops,
        role: "helper",
        switching: true,
        chats: {
          nam: makeChat([{ kind: "assistant", id: "a1", ts: Math.floor(NOW / 1000) - 10, text: "ออเดอร์สาขาหลักครบแล้ว" }]),
        },
      }),
    );
    expect(midSwitch).toBeNull();

    // Offline on shop-beta must NOT read shop-alpha's retained surface even though both have identical names.
    const betaOffline = buildHomeProjection(
      makeInput({
        shopId: "shop-beta",
        shops: identicalShops,
        role: "helper",
        offline: true,
        cachedAt: NOW - 120_000,
      }),
    );
    expect(betaOffline!.scope.shopId).toBe("shop-beta");
    expect(betaOffline!.kind).toBe("empty");
    expect(betaOffline!.signedReply).toBeNull();
    expect(betaOffline!.retainedAgeAt).toBe(NOW - 120_000);
  });

  it("retains last known context with its age on offline and failed refresh for that exact workspace", () => {
    const liveAt = NOW - 5 * 60_000;
    const live = buildHomeProjection(
      makeInput({
        nowMs: liveAt,
        chats: {
          pim: makeChat([{ kind: "assistant", id: "p1", ts: Math.floor(liveAt / 1000), text: "ร่างโพสต์โปรโมชันเสร็จแล้ว" }]),
        },
      }),
    );
    expect(live!.kind).toBe("returning");

    // Offline with empty live payload retains the last known returning context and age.
    const offlineSurface = buildHomeProjection(
      makeInput({
        offline: true,
        cachedAt: liveAt,
        nowMs: NOW,
        chats: {},
      }),
    );
    expect(offlineSurface!.kind).toBe("returning");
    expect(offlineSurface!.scope.status).toBe("stale");
    expect(offlineSurface!.signedReply?.excerpt).toBe("ร่างโพสต์โปรโมชันเสร็จแล้ว");
    expect(offlineSurface!.retainedAgeAt).toBe(liveAt);
    expect(formatRetainedAge(liveAt, NOW)).toMatch(/\d{2}:\d{2}/);

    // Failed refresh marks status "failed" while preserving the last known context.
    const failedSurface = buildHomeProjection(
      makeInput({
        refreshFailed: true,
        cachedAt: liveAt,
        nowMs: NOW,
        chats: {},
      }),
    );
    expect(failedSurface!.kind).toBe("returning");
    expect(failedSurface!.scope.status).toBe("failed");
    expect(failedSurface!.signedReply?.excerpt).toBe("ร่างโพสต์โปรโมชันเสร็จแล้ว");
    expect(failedSurface!.retainedAgeAt).toBe(liveAt);
  });

  it("clears retained surfaces and saved focus targets on deliberate sign-out (raiseDraftGen)", () => {
    buildHomeProjection(
      makeInput({
        chats: {
          nam: makeChat([{ kind: "assistant", id: "m1", ts: Math.floor(NOW / 1000), text: "ข้อความส่วนตัวของร้าน" }]),
        },
      }),
    );
    rememberHomeFocus("shop-a", "dest-jobs");
    expect(readKeptHomeSurface("shop-a")).not.toBeNull();

    raiseDraftGen();
    announceDraftGen();
    expect(readKeptHomeSurface("shop-a")).toBeNull();
    expect(takeHomeFocus("shop-a")).toBeNull();
  });

  it("enforces MAX_KEPT_HOME_SHOPS + 1 eviction bound on retained surfaces and focus entries", () => {
    for (let i = 0; i < MAX_KEPT_HOME_SHOPS + 1; i += 1) {
      const id = `shop-${i}`;
      buildHomeProjection(
        makeInput({
          shopId: id,
          shopName: `Shop ${i}`,
          shops: [{ id, name: `Shop ${i}`, role: "owner", owner: "Mali" }],
          chats: {
            nam: makeChat([{ kind: "assistant", id: `m-${i}`, ts: Math.floor(NOW / 1000), text: `Reply ${i}` }]),
          },
        }),
      );
      rememberHomeFocus(id, `focus-${i}`);
    }
    expect(readKeptHomeSurface("shop-0")).toBeNull();
    expect(readKeptHomeSurface(`shop-${MAX_KEPT_HOME_SHOPS}`)).not.toBeNull();
    expect(takeHomeFocus("shop-0")).toBeNull();
    expect(takeHomeFocus(`shop-${MAX_KEPT_HOME_SHOPS}`)).toBe(`focus-${MAX_KEPT_HOME_SHOPS}`);
  });

  it("masks secrets before truncating long excerpts and avoids splitting surrogate pairs", () => {
    const secret = "sk-abcdefghijklmnopqrstuvwxyz1234567890";
    const raw = `Prefix ${secret} ${"ก".repeat(REPLY_EXCERPT_MAX + 30)}`;
    const out = safeReplyExcerpt(raw);
    expect(out.length).toBeLessThanOrEqual(REPLY_EXCERPT_MAX);
    expect(out).not.toContain("sk-abcdef");
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("HomeView Thai-first chat surface rendering", () => {
  it("renders Thai destinations, visible current shop, Code, SR landmarks, and empty vs returning content across all locales", () => {
    const returningSurface = buildHomeProjection(
      makeInput({
        shops: [
          { id: "shop-a", name: "ร้านบ้านมะลิ", role: "owner", owner: "Mali" },
          { id: "shop-b", name: "ร้านบ้านมะลิ", role: "helper", owner: "Som" },
        ],
        threads: {
          nam: [
            {
              thread: "t1",
              title: "สรุปยอดวันนี้",
              cwd: "",
              started_at: Math.floor(NOW / 1000) - 60,
              last: Math.floor(NOW / 1000),
              running: false,
              needs: false,
              message_count: 1,
            },
          ],
        },
        chats: {
          "fold:nam:t1": makeChat([{ kind: "assistant", id: "r1", ts: Math.floor(NOW / 1000), text: "สรุปยอดส่งแล้ว" }]),
        },
        jobs: [
          { id: "j1", title: "Order", bot: "nam", stage: "working", at: Math.floor(NOW / 1000) },
          { id: "j2", title: "Draft", bot: "pim", stage: "drafted", at: Math.floor(NOW / 1000) },
        ],
      }),
    );

    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(
        createElement(HomeView, {
          greeting: "สวัสดี มะลิ",
          mode: "chat",
          modes: ["chat", "make"],
          kit: "Kit",
          box: createElement("div", { "data-testid": "the-box" }),
          onMode: noop,
          starters: ["ช่วยตอบลูกค้า"],
          onStarter: noop,
          asks: [],
          waiting: 0,
          onSeeAll: noop,
          working: [],
          onSeeTeam: noop,
          surface: returningSurface,
          nowMs: NOW,
        }),
      );
      expect(html).toContain('role="region"');
      expect(html).toContain("<nav ");
      expect(html).toContain('data-testid="home-current-shop"');
      expect(html).toContain("ร้านบ้านมะลิ");
      expect(html).toContain('data-testid="home-shop-disambiguator"');
      expect(html).toContain(t("hchat.dest.chat"));
      expect(html).toContain(t("hchat.dest.jobs"));
      expect(html).toContain(t("hchat.dest.results"));
      if (lang === "th") {
        expect(html).toContain("แชต");
        expect(html).toContain("งาน");
        expect(html).toContain("ผลงาน");
      } else if (lang === "en") {
        expect(html).toContain(">Chat<");
        expect(html).toContain(">Jobs<");
        expect(html).toContain(">Results<");
        expect(html).not.toContain(">แชต<");
        expect(html).not.toContain(">งาน<");
        expect(html).not.toContain(">ผลงาน<");
      }
      expect(html).toContain('data-testid="dest-code"');
      expect(html).toContain('data-testid="home-returning"');
      expect(html).toContain('data-testid="home-current-thread"');
      expect(html).toContain('data-testid="home-signed-reply"');
      expect(html).toContain('data-testid="home-next-action"');
      expect(html).toContain('data-testid="home-review-route"');
      expect(html).not.toContain("<form");
      expect(html).not.toContain("<input");
    }
  });

  it("renders an empty shop starter prompt and retained offline notice when applicable", () => {
    const emptySurface = buildHomeProjection(makeInput({ offline: true, cachedAt: NOW - 60_000 }));
    setLang("en");
    const html = renderToString(
      createElement(HomeView, {
        greeting: "Morning, Mali",
        mode: "chat",
        modes: ["chat"],
        box: createElement("div", { "data-testid": "the-box" }),
        onMode: noop,
        starters: ["ช่วยตอบลูกค้าที่รอใน LINE"],
        onStarter: noop,
        asks: [],
        waiting: 0,
        onSeeAll: noop,
        working: [],
        onSeeTeam: noop,
        surface: emptySurface,
        nowMs: NOW,
      }),
    );
    expect(html).toContain('data-testid="home-empty-starter"');
    expect(html).not.toContain('data-testid="home-returning"');
    expect(html).toContain('data-testid="home-retained-age"');
  });
});
