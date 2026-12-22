// Tests for the Thai-first mobile Home chat model and HomeScreen surface (UX H01, #1150).
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileHostProvider } from "../src/host";
import { MobileShell, type ShellWords } from "../src/shell/MobileShell";
import { HomeComposer, HomeScreen } from "../src/screens/home/HomeScreen";
import {
  canCompareWorkScopes,
  clearMobileHomeContexts,
  clearMobileWorkspaceDrafts,
  countMobileUnreadResults,
  dropMobileWorkspaceDraft,
  keepMobileHomeContext,
  markMobileResultRead,
  MAX_KEPT_MOBILE_DRAFTS,
  MAX_KEPT_MOBILE_WORKSPACES,
  mobileSafeExcerpt,
  mobileShopDisambiguator,
  readMobileHomeContext,
  readMobileWorkspaceDraft,
  resolveMobileHomeContext,
  saveMobileWorkspaceDraft,
  THAI_SURFACE_LABELS,
  type MobileHomeContext,
} from "../src/screens/home/chatHomeModel";
import { phoneWords } from "./words";

const f = phoneWords.frame;
const noop = () => undefined;
const shellWords: ShellWords = {
  home: "แชต",
  manut: "Manut",
  more: "More",
  back: "Back",
  menu: "Menu",
  tabs: "Sections",
  practice: "Practice",
  exitPractice: "Exit",
};

function makeContext(over: Partial<MobileHomeContext> = {}): MobileHomeContext {
  return {
    scope: {
      shopId: "shop-a",
      shopName: "ร้านบ้านมะลิ",
      role: "owner",
      refreshSeq: 1,
      refreshedAt: Date.parse("2026-12-22T09:00:00Z"),
      status: "live",
      disambiguator: null,
    },
    counts: { waitingJobs: 0, openDecisions: 0, unreadResults: 0 },
    kind: "empty",
    starter: {
      label: "เริ่มต้น",
      text: "ช่วยตอบลูกค้าที่รอใน LINE",
      onPick: noop,
    },
    destinations: {
      navLabel: "Workspace destinations",
      onChat: noop,
      onJobs: noop,
      onResults: noop,
      onCode: noop,
      codeLabel: "Code",
    },
    ...over,
  };
}

afterEach(() => {
  clearMobileWorkspaceDrafts();
  clearMobileHomeContexts();
});

describe("chatHomeModel (UX H01, #1150)", () => {
  it("keeps Thai-first destination labels consistent with desktop", () => {
    expect(THAI_SURFACE_LABELS).toEqual({
      chat: "แชต",
      jobs: "งาน",
      results: "ผลงาน",
    });
  });

  it("disambiguates two shops with identical names by owner or index", () => {
    const shops = [
      { id: "s1", name: "ร้านบ้านมะลิ", owner: "Mali" },
      { id: "s2", name: "ร้านบ้านมะลิ", owner: "Som" },
    ];
    expect(mobileShopDisambiguator("s1", "ร้านบ้านมะลิ", shops)).toBe("Mali");
    expect(mobileShopDisambiguator("s2", "ร้านบ้านมะลิ", shops)).toBe("Som");

    const sameOwner = [
      { id: "s1", name: "ร้านบ้านมะลิ", owner: "Mali" },
      { id: "s2", name: "ร้านบ้านมะลิ", owner: "Mali" },
    ];
    expect(mobileShopDisambiguator("s1", "ร้านบ้านมะลิ", sameOwner)).toBe("#1");
    expect(mobileShopDisambiguator("s2", "ร้านบ้านมะลิ", sameOwner)).toBe("#2");
  });

  it("preserves thread, unsent Thai text, attachments, and focus per shopId across keyboard and Back", () => {
    saveMobileWorkspaceDraft({
      shopId: "shop-a",
      chatKey: "nam:t1",
      threadId: "t1",
      text: "ส่งโปรเดือนนี้ให้ลูกค้าเก่า",
      attachments: ["menu.png", "price.pdf"],
      focusTarget: "composer",
      updatedAt: 1_700_000_000_000,
    });
    saveMobileWorkspaceDraft({
      shopId: "shop-b",
      chatKey: "nam:t1",
      threadId: "t1",
      text: "ข้อความอีกสาขา",
      attachments: [],
      focusTarget: "review",
      updatedAt: 1_700_000_000_500,
    });

    const a = readMobileWorkspaceDraft("shop-a", "nam:t1");
    const b = readMobileWorkspaceDraft("shop-b", "nam:t1");
    expect(a?.text).toBe("ส่งโปรเดือนนี้ให้ลูกค้าเก่า");
    expect(a?.attachments).toEqual(["menu.png", "price.pdf"]);
    expect(a?.focusTarget).toBe("composer");
    expect(b?.text).toBe("ข้อความอีกสาขา");
    expect(b?.focusTarget).toBe("review");

    dropMobileWorkspaceDraft("shop-a", "nam:t1");
    expect(readMobileWorkspaceDraft("shop-a", "nam:t1")).toBeNull();
    expect(readMobileWorkspaceDraft("shop-b", "nam:t1")?.text).toBe("ข้อความอีกสาขา");
  });

  it("suppresses cross-shop flash while switching and retains per-shop offline/failed context with age", () => {
    const returningA = makeContext({
      kind: "returning",
      signedReply: { senderName: "Nam", excerpt: "ตอบลูกค้าสาขาหลักแล้ว" },
    });
    expect(
      resolveMobileHomeContext({
        shopId: "shop-a",
        switching: false,
        offline: false,
        refreshFailed: false,
        live: returningA,
      }),
    ).toBe(returningA);

    // Mid-switch to shop-b (even with identical name) returns null.
    expect(
      resolveMobileHomeContext({
        shopId: "shop-b",
        switching: true,
        offline: false,
        refreshFailed: false,
        live: returningA,
      }),
    ).toBeNull();

    // Offline on shop-a retains shop-a's context with stale status and notice.
    const offlineA = resolveMobileHomeContext({
      shopId: "shop-a",
      switching: false,
      offline: true,
      refreshFailed: false,
      live: null,
      retainedNotice: "ข้อมูลล่าสุดเมื่อ 09:00",
      retainedAt: Date.parse("2026-12-22T09:00:00Z"),
    });
    expect(offlineA?.scope.status).toBe("stale");
    expect(offlineA?.signedReply?.excerpt).toBe("ตอบลูกค้าสาขาหลักแล้ว");
    expect(offlineA?.retainedNotice).toBe("ข้อมูลล่าสุดเมื่อ 09:00");

    // Failed refresh on shop-b (same name, different id) must NOT leak shop-a's retained context.
    const failedB = resolveMobileHomeContext({
      shopId: "shop-b",
      switching: false,
      offline: false,
      refreshFailed: true,
      live: null,
    });
    expect(failedB).toBeNull();
  });

  it("enforces MAX_KEPT_MOBILE_DRAFTS + 1 and MAX_KEPT_MOBILE_WORKSPACES + 1 eviction bounds", () => {
    for (let i = 0; i < MAX_KEPT_MOBILE_DRAFTS + 1; i += 1) {
      saveMobileWorkspaceDraft({
        shopId: `shop-${i}`,
        chatKey: "nam",
        text: `draft ${i}`,
        attachments: [],
        focusTarget: "composer",
        updatedAt: i,
      });
    }
    expect(readMobileWorkspaceDraft("shop-0", "nam")).toBeNull();
    expect(readMobileWorkspaceDraft(`shop-${MAX_KEPT_MOBILE_DRAFTS}`, "nam")?.text).toBe(`draft ${MAX_KEPT_MOBILE_DRAFTS}`);

    for (let i = 0; i < MAX_KEPT_MOBILE_WORKSPACES + 1; i += 1) {
      keepMobileHomeContext(
        makeContext({
          scope: {
            shopId: `ws-${i}`,
            shopName: `Shop ${i}`,
            role: "owner",
            refreshSeq: i,
            refreshedAt: i,
            status: "live",
            disambiguator: null,
          },
        }),
      );
    }
    expect(readMobileHomeContext("ws-0")).toBeNull();
    expect(readMobileHomeContext(`ws-${MAX_KEPT_MOBILE_WORKSPACES}`)).not.toBeNull();
  });

  it("masks secrets before truncating signed reply excerpts", () => {
    const out = mobileSafeExcerpt(`Token sk-secretvalue1234567890abcdef1234567890 ${"ข".repeat(160)}`);
    expect(out.length).toBeLessThanOrEqual(140);
    expect(out).not.toContain("sk-secretvalue");
  });

  it("compares mobile work scopes strictly by shop, role, and refreshSeq and tracks unread results independently", () => {
    const a = makeContext().scope;
    const same = { ...a };
    const diffShop = { ...a, shopId: "shop-b" };
    const diffRole = { ...a, role: "helper" as const };
    const diffSeq = { ...a, refreshSeq: a.refreshSeq + 1 };

    expect(canCompareWorkScopes(a, same)).toBe(true);
    expect(canCompareWorkScopes(a, diffShop)).toBe(false);
    expect(canCompareWorkScopes(a, diffRole)).toBe(false);
    expect(canCompareWorkScopes(a, diffSeq)).toBe(false);

    expect(countMobileUnreadResults("shop-a", ["r1", "r1", "r2"])).toBe(2);
    expect(markMobileResultRead("shop-a", "r1")).toBe(true);
    expect(countMobileUnreadResults("shop-a", ["r1", "r2"])).toBe(1);
    expect(countMobileUnreadResults("shop-b", ["r1", "r2"])).toBe(2);
    clearMobileHomeContexts();
    expect(countMobileUnreadResults("shop-a", ["r1", "r2"])).toBe(2);
  });
});

describe("HomeScreen Thai-first workspace surface inside MobileShell", () => {
  it("renders empty shop with one starter, Thai destinations, Code, provider Setup/Sample fallback, and composer above keyboard", () => {
    const onPick = vi.fn();
    const onSetup = vi.fn();
    const onSample = vi.fn();
    const onCode = vi.fn();
    const onStart = vi.fn();

    render(
      <MobileHostProvider host={{ YourMac: () => null }}>
        <MobileShell
          words={shellWords}
          tab="home"
          onTab={noop}
          title="แชต"
          keyboard={300}
          wide={false}
          modal={false}
          pill={<HomeComposer words={f} state="start" onStart={onStart} />}
        >
          <HomeScreen
            words={f}
            greeting="สวัสดี"
            name="มะลิ"
            needs={null}
            open={noop}
            deck={[]}
            clear={false}
            openNeeds={noop}
            workspaceContext={makeContext({
              starter: { label: "เริ่มต้น", text: "ช่วยตอบลูกค้าที่รอใน LINE", onPick },
              destinations: {
                navLabel: "เมนูร้าน",
                onChat: noop,
                onJobs: noop,
                onResults: noop,
                onCode,
                codeLabel: "Code",
              },
              providerUnavailable: {
                message: "ยังไม่ได้ตั้งค่า AI",
                setupLabel: "ตั้งค่า AI",
                sampleLabel: "ลองโหมดตัวอย่าง",
                onSetup,
                onSample,
              },
            })}
          />
        </MobileShell>
      </MobileHostProvider>,
    );

    const frame = document.querySelector<HTMLElement>(".pf");
    expect(frame?.style.getPropertyValue("--pf-kb")).toBe("300px");
    expect(screen.getByTestId("mobile-home-surface")).toBeTruthy();
    expect(screen.getByTestId("mobile-current-shop").textContent).toContain("ร้านบ้านมะลิ");
    expect(screen.getByTestId("mobile-dest-chat").textContent).toBe("แชต");
    expect(screen.getByTestId("mobile-dest-jobs").textContent).toContain("งาน");
    expect(screen.getByTestId("mobile-dest-results").textContent).toContain("ผลงาน");
    expect(screen.getByTestId("mobile-dest-code").textContent).toBe("Code");
    expect(screen.getByTestId("home-composer")).toBeTruthy();

    fireEvent.click(screen.getByTestId("mobile-empty-starter"));
    expect(onPick).toHaveBeenCalledWith("ช่วยตอบลูกค้าที่รอใน LINE");

    fireEvent.click(screen.getByTestId("mobile-provider-setup"));
    expect(onSetup).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("mobile-provider-sample"));
    expect(onSample).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("mobile-dest-code"));
    expect(onCode).toHaveBeenCalledTimes(1);
  });

  it("renders returning shop thread, signed reply, next action, review route, disambiguator, and retained age", () => {
    const onOpenThread = vi.fn();
    const onNext = vi.fn();
    const onReview = vi.fn();

    render(
      <HomeScreen
        words={f}
        greeting="สวัสดี"
        name="มะลิ"
        needs={null}
        open={noop}
        deck={[]}
        clear={false}
        openNeeds={noop}
        workspaceContext={makeContext({
          scope: {
            shopId: "shop-a",
            shopName: "ร้านบ้านมะลิ",
            role: "owner",
            refreshSeq: 2,
            refreshedAt: Date.parse("2026-12-22T09:00:00Z"),
            status: "stale",
            disambiguator: "Mali",
          },
          counts: { waitingJobs: 2, openDecisions: 1, unreadResults: 3 },
          kind: "returning",
          currentThread: {
            title: "ลูกค้าถามส่งด่วน",
            target: { shopId: "shop-a", chatKey: "nam:t1", threadId: "t1" },
            onOpen: onOpenThread,
          },
          signedReply: { senderName: "Nam", excerpt: "ร่างคำตอบให้คุณพลอยแล้ว" },
          nextAction: { label: "ตรวจคำขอที่รอ", onRun: onNext },
          reviewRoute: { label: "ตรวจงาน (1)", count: 1, onOpen: onReview },
          retainedNotice: "แสดงข้อมูลล่าสุดเมื่อ 09:00",
        })}
      />,
    );

    expect(screen.getByTestId("mobile-shop-disambiguator").textContent).toBe("Mali");
    expect(screen.getByTestId("mobile-dest-jobs-count").textContent).toBe("2");
    expect(screen.getByTestId("mobile-dest-results-count").textContent).toBe("3");
    expect(screen.getByTestId("mobile-retained-age").textContent).toContain("09:00");
    expect(screen.getByTestId("mobile-signed-reply").textContent).toContain("Nam");
    expect(screen.getByTestId("mobile-signed-reply").textContent).toContain("ร่างคำตอบให้คุณพลอยแล้ว");

    fireEvent.click(screen.getByTestId("mobile-current-thread"));
    expect(onOpenThread).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("mobile-next-action"));
    expect(onNext).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("mobile-review-route"));
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it("deduplicates repeated approval title, Morning Brief deck text, and identical adjacent Needs you buttons", () => {
    const briefText = "Practice summary: yesterday Nam answered 6 customer questions and Pim drafted one post.";
    render(
      <HomeScreen
        words={f}
        greeting="Good morning"
        name="Fon"
        needs={{ count: 6, title: "Sends a reply to a customer on LINE. It can't be unsent." }}
        open={noop}
        deck={[{ id: "brief-1", source: "cloud", title: "Morning brief", text: briefText, go: { kind: "feed" } }]}
        clear={false}
        openNeeds={noop}
        workspaceContext={makeContext({
          scope: {
            shopId: "shop-a",
            shopName: "Northlight Studio",
            role: "owner",
            refreshSeq: 1,
            refreshedAt: Date.now(),
            status: "live",
            disambiguator: null,
          },
          counts: { waitingJobs: 6, openDecisions: 6, unreadResults: 1 },
          kind: "returning",
          currentThread: {
            title: "Sends a reply to a customer on LINE. It can't be unsent.",
            target: { shopId: "shop-a", chatKey: "manut" },
            onOpen: noop,
          },
          signedReply: { senderName: "Manut", excerpt: briefText },
          nextAction: { label: "Needs you", onRun: noop },
          reviewRoute: { label: "Needs you", count: 6, onOpen: noop },
        })}
      />,
    );

    expect(screen.getAllByText("Sends a reply to a customer on LINE. It can't be unsent.")).toHaveLength(1);
    expect(screen.queryByTestId("mobile-current-thread")).toBeNull();
    expect(screen.getAllByText(briefText)).toHaveLength(1);
    expect(screen.queryByTestId("mobile-signed-reply")).toBeNull();
    expect(screen.queryByTestId("mobile-next-action")).toBeNull();
    expect(screen.getByTestId("mobile-review-route").textContent).toContain("Needs you");
    expect(screen.getByTestId("mobile-review-count").textContent).toBe("6");
  });
});
