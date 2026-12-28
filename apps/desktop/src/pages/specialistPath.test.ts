// @vitest-environment jsdom
// Connected specialist path from a signed reply to the team panel, job, and source thread (UX C03, #1157).
// Covers two roles, two members with similar display names, mid-session reassignment/pause/removal history labels,
// unanswered question actor attribution, restricted helper live permission refresh (#1134 helperAccess), Back
// restoration of message/scroll/draft/focus, sign-out clearing, and 4-locale parity.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { setLang, t } from "../i18n";
import { clearJump, takeJump } from "../chat/parts/jump";
import type { Bot } from "../lib/protocol";
import type { JobRow } from "../runtime/mission";
import { setChatRoute, type Ask } from "../state/store";
import { withoutTags } from "../withoutTags";
import { buildAccessSnapshot } from "./helperAccess";
import { powerRows } from "./addMemberRules";
import { MemberPageView } from "./MemberPage";
import {
  activeSpecialistOrigin,
  armReturnToSource,
  clearAllSpecialistPaths,
  disambiguateMemberLabel,
  filterPermittedMemberJobs,
  MAX_SPECIALIST_ORIGINS,
  openSpecialistPath,
  resolveMemberControls,
  resolveMemberHistoryState,
  resolveSignedSpecialist,
  resolveUnansweredQuestions,
  returnToSource,
  takeReturnRestore,
} from "./specialistPath";

const NOW = Date.UTC(2026, 11, 22, 10, 0);

const bot = (name: string, display_name: string, description: string, over: Partial<Bot> = {}): Bot => ({
  name,
  display_name,
  description,
  is_default: name === "buddy",
  model: "gpt-5",
  provider: "openai",
  status: "online",
  running: false,
  paused: false,
  ...over,
});

const job = (id: string, title: string, botName: string, stage: JobRow["stage"] = "working", at = Math.floor(NOW / 1000) - 120): JobRow => ({
  id,
  title,
  bot: botName,
  stage,
  at,
});

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

beforeEach(() => {
  setLang("en");
  clearAllSpecialistPaths();
  clearJump();
});

afterEach(() => {
  setLang("en");
  clearAllSpecialistPaths();
  clearJump();
});

describe("specialist path from signed replies (UX C03, #1157)", () => {
  const bots = [
    bot("buddy", "Manut", "Lead"),
    bot("nam", "Nok", "Customer replies"),
    bot("ton", "Nok S.", "Books and receipts"),
    bot("pim", "Pim", "Social posts"),
  ];

  it("disambiguates two specialists with similar display names across two roles using role and linked job", () => {
    const memberList = bots.map((b) => ({ name: b.name, displayName: b.display_name, role: b.description }));
    expect(disambiguateMemberLabel(memberList[1], memberList)).toBe("Nok · Customer replies");
    expect(disambiguateMemberLabel(memberList[2], memberList)).toBe("Nok S. · Books and receipts");
    expect(disambiguateMemberLabel(memberList[3], memberList)).toBe("Pim");

    // Two identical display names: linked job id picks the right specialist without confusion.
    const sameDisplayBots = [
      bot("buddy", "Manut", "Lead"),
      bot("nam", "Nok", "Customer replies"),
      bot("ton", "Nok", "Books and receipts"),
    ];
    const jobs = [job("job-books", "Check weekly receipts", "ton")];
    const resolved = resolveSignedSpecialist({
      job: { id: "job-books", draft: true, who: "Nok" },
      chatBot: "buddy",
      bots: sameDisplayBots,
      jobs,
    });
    expect(resolved).toEqual({
      memberId: "ton",
      displayName: "Nok · Books and receipts",
      role: "Books and receipts",
      known: true,
      jobId: "job-books",
    });
  });

  it("keeps removed specialists reachable from historical signed replies without inventing active status", () => {
    const resolved = resolveSignedSpecialist({
      job: { id: "job-old", draft: true, who: "Ploy" },
      chatBot: "buddy",
      bots,
    });
    expect(resolved).toEqual({
      memberId: "ploy",
      displayName: "Ploy",
      role: null,
      known: false,
      jobId: "job-old",
    });

    const history = resolveMemberHistoryState({
      memberId: "ploy",
      memberDisplayName: "Ploy",
      origin: {
        shopId: "shop-a",
        sourceChat: "buddy",
        sourceLabel: "Manut",
        messageId: "m-1",
        jobId: "job-old",
        signedMemberId: "ploy",
        signedMemberName: "Ploy",
        scrollTop: 240,
        draftText: "Unsent follow-up",
        returnFocusSelector: '[data-row="m-1"] [data-testid="signed-reply-link"]',
        gen: 0,
      },
      bots,
      jobs: [],
      teamPaused: false,
    });
    expect(history.kind).toBe("removed");
    expect(history.tag).toBe("Removed");
    expect(history.label).toContain("Removed from the team");
    expect(history.leadName).toBe("Manut");
  });

  it("reports accurate history labels for paused, team-paused, and mid-session reassigned specialists without auto-reassignment", () => {
    const origin = openSpecialistPath({
      shopId: "shop-a",
      sourceChat: "buddy",
      sourceLabel: "Manut",
      messageId: "m-42",
      jobId: "job-1",
      signedMemberId: "nam",
      signedMemberName: "Nok · Customer replies",
      signedMemberRole: "Customer replies",
      scrollTop: 320,
      draftText: "Check order #55",
      returnFocusSelector: '[data-row="m-42"] [data-testid="signed-reply-link"]',
    });

    // Paused single member
    const pausedBots = bots.map((b) => (b.name === "nam" ? { ...b, paused: true } : b));
    const paused = resolveMemberHistoryState({
      memberId: "nam",
      memberDisplayName: "Nok · Customer replies",
      origin,
      bots: pausedBots,
      jobs: [job("job-1", "Reply to order #55", "nam", "paused")],
      teamPaused: false,
      pausedMembers: { nam: Math.floor(NOW / 1000) - 60 },
    });
    expect(paused.kind).toBe("paused");
    expect(paused.label).toContain("Paused.");

    // Team-wide pause
    const teamPaused = resolveMemberHistoryState({
      memberId: "nam",
      memberDisplayName: "Nok · Customer replies",
      origin,
      bots,
      jobs: [job("job-1", "Reply to order #55", "nam", "paused")],
      teamPaused: true,
    });
    expect(teamPaused.kind).toBe("paused_team");
    expect(teamPaused.label).toContain("Everyone is paused");

    // Mid-session reassignment: job-1 moved from nam to pim
    const reassigned = resolveMemberHistoryState({
      memberId: "nam",
      memberDisplayName: "Nok · Customer replies",
      origin,
      bots,
      jobs: [job("job-1", "Reply to order #55", "pim", "working")],
      teamPaused: false,
    });
    expect(reassigned.kind).toBe("reassigned");
    expect(reassigned.tag).toBe("Reassigned");
    expect(reassigned.currentAssigneeId).toBe("pim");
    expect(reassigned.currentAssigneeName).toBe("Pim");
    expect(reassigned.label).toBe("Reassigned: Nok · Customer replies signed this reply; Pim now handles this job.");
  });

  it("arms exact message jump, scroll offset, and focus restoration on Back and clears on sign-out", () => {
    const origin = openSpecialistPath({
      shopId: "shop-a",
      sourceChat: "buddy",
      sourceLabel: "Manut",
      messageId: "m-9",
      jobId: "job-9",
      signedMemberId: "nam",
      signedMemberName: "Nok",
      scrollTop: 412,
      draftText: "Keep this unsent draft",
      returnFocusSelector: '[data-row="m-9"] [data-testid="signed-reply-link"]',
    });
    expect(activeSpecialistOrigin("shop-a")?.draftText).toBe("Keep this unsent draft");

    armReturnToSource(origin);
    expect(takeJump("buddy", (id) => id === "m-9")).toBe("m-9");
    expect(takeReturnRestore("shop-a", "buddy", "m-9")).toEqual({
      scrollTop: 412,
      returnFocusSelector: '[data-row="m-9"] [data-testid="signed-reply-link"]',
    });
    // One-shot restore does not replay twice
    expect(takeReturnRestore("shop-a", "buddy", "m-9")).toBeNull();

    // Deliberate sign-out clears active origins
    openSpecialistPath({
      shopId: "shop-a",
      sourceChat: "buddy",
      sourceLabel: "Manut",
      messageId: "m-10",
      jobId: "job-10",
      signedMemberId: "nam",
      signedMemberName: "Nok",
      scrollTop: 100,
      draftText: "Secret draft",
      returnFocusSelector: null,
    });
    raiseDraftGen();
    announceDraftGen();
    expect(activeSpecialistOrigin("shop-a")).toBeNull();
  });

  it("goes back to the chat the member's page was opened from, a chat of its own as that chat is opened (item 383c3a)", () => {
    const own = "fold:buddy:t1";
    const opened = vi.fn();
    const from = (sourceChat: string) =>
      openSpecialistPath({ shopId: "shop-a", sourceChat, sourceLabel: "Manut", messageId: "m1", jobId: null, signedMemberId: "nam", signedMemberName: "Nam", scrollTop: 0, draftText: "", returnFocusSelector: null });
    const main = vi.fn();
    setChatRoute(own, { send: vi.fn(), interrupt: vi.fn(), approve: vi.fn(), clarify: vi.fn(), label: "Manut", open: opened });
    try {
      returnToSource(from(own), main);
      // its key names no member, so opening it as one would show an empty chat of nobody's
      expect(main).not.toHaveBeenCalled();
      expect(opened).toHaveBeenCalledTimes(1);
      expect(takeJump(own, () => true)).toBe("m1");
      expect(takeReturnRestore("shop-a", own, "m1")).not.toBeNull();
      expect(activeSpecialistOrigin("shop-a")).toBeNull();
      returnToSource(from("nam"), main);
      expect(main.mock.calls).toEqual([["nam"]]);
      expect(opened).toHaveBeenCalledTimes(1);
      expect(activeSpecialistOrigin("shop-a")).toBeNull();
    } finally {
      setChatRoute(own, null);
    }
  });

  it("keeps header-face restores (messageId null) separate from timeline row restores and distinguishes faces by selector (item 383c4d)", () => {
    const own = "fold:buddy:t2";
    const fromHeader = openSpecialistPath({
      shopId: "shop-a",
      sourceChat: own,
      sourceLabel: "Friday replies",
      messageId: null,
      jobId: "j1",
      signedMemberId: "nam",
      signedMemberName: "Nam",
      scrollTop: 180,
      draftText: "",
      returnFocusSelector: '[data-testid="thread-face-nam"]',
    });
    armReturnToSource(fromHeader);
    // A timeline row (`messageId: "m1"`) must not steal a header face's restore, nor may another header face.
    expect(takeReturnRestore("shop-a", own, "m1")).toBeNull();
    expect(takeReturnRestore("shop-a", own, null, '[data-testid="thread-face-pim"]')).toBeNull();
    expect(takeReturnRestore("shop-a", own, null, '[data-testid="thread-face-nam"]')).toEqual({
      scrollTop: 180,
      returnFocusSelector: '[data-testid="thread-face-nam"]',
    });
    expect(takeReturnRestore("shop-a", own, null, '[data-testid="thread-face-nam"]')).toBeNull();

    // Conversely, a header face (`messageId: null`) must not steal a timeline row's restore.
    const fromLine = openSpecialistPath({
      shopId: "shop-a",
      sourceChat: own,
      sourceLabel: "Manut",
      messageId: "m-line",
      jobId: "j2",
      signedMemberId: "nam",
      signedMemberName: "Nam",
      scrollTop: 95,
      draftText: "",
      returnFocusSelector: null,
    });
    armReturnToSource(fromLine);
    expect(takeReturnRestore("shop-a", own, null, '[data-testid="thread-face-nam"]')).toBeNull();
    expect(takeReturnRestore("shop-a", own, "m-line")).toEqual({ scrollTop: 95, returnFocusSelector: null });
  });

  it("caps stored specialist origins at MAX_SPECIALIST_ORIGINS", () => {
    for (let i = 0; i < MAX_SPECIALIST_ORIGINS + 5; i++) {
      openSpecialistPath({
        shopId: `shop-${i}`,
        sourceChat: "buddy",
        sourceLabel: "Manut",
        messageId: `m-${i}`,
        jobId: `j-${i}`,
        signedMemberId: "nam",
        signedMemberName: "Nok",
        scrollTop: i,
        draftText: "",
        returnFocusSelector: null,
      });
    }
    expect(activeSpecialistOrigin("shop-0")).toBeNull();
    expect(activeSpecialistOrigin(`shop-${MAX_SPECIALIST_ORIGINS + 4}`)).not.toBeNull();
  });

  it("names who can act on unanswered questions and enforces live helper permission restrictions via helperAccess", () => {
    const ownerSnap = buildAccessSnapshot({
      shop: "shop-a",
      row: { id: "shop-a", name: "Northlight Studio", owner: "Fon", role: "owner" },
      nowMs: NOW,
    });
    const helperInsideSnap = buildAccessSnapshot({
      shop: "shop-a",
      row: { id: "shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" },
      place: { hours: { from: "08:00", to: "18:00" }, mayHours: false, sees: { sales: false, chats: true } },
      nowMs: NOW,
      timeZone: "UTC",
    });
    const helperOutsideSnap = buildAccessSnapshot({
      shop: "shop-a",
      row: { id: "shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" },
      place: { hours: { from: "20:00", to: "23:00" }, mayHours: false, sees: { sales: false, chats: true } },
      nowMs: NOW,
      timeZone: "UTC",
    });
    const helperRevokedChatsSnap = buildAccessSnapshot({
      shop: "shop-a",
      row: { id: "shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" },
      place: { hours: { from: "08:00", to: "18:00" }, mayHours: false, sees: { sales: false, chats: false } },
      nowMs: NOW,
      timeZone: "UTC",
    });
    const removedHelperSnap = buildAccessSnapshot({
      shop: "shop-a",
      row: null,
      left: { id: "shop-a", name: "Northlight Studio", owner: "Fon", why: "removed", at: null },
      nowMs: NOW,
    });

    const asks: Ask[] = [
      {
        bot: "nam",
        ts: Math.floor(NOW / 1000),
        item: {
          kind: "approval",
          id: "ask-money",
          ts: Math.floor(NOW / 1000),
          request_id: "req-money",
          title: "Approve supplier payout of 4,500 THB",
          command: "payment.transfer",
          choices: ["once", "deny"],
          approvalKind: "money",
          member: "Nok",
          shop: { id: "shop-a", name: "Northlight Studio", role: "helper", owner: "Fon" },
        },
      },
      {
        bot: "nam",
        ts: Math.floor(NOW / 1000),
        item: {
          kind: "approval",
          id: "ask-reply",
          ts: Math.floor(NOW / 1000),
          request_id: "req-reply",
          title: "Reply to Khun Noi about delivery",
          command: "line.reply",
          choices: ["once", "deny"],
          approvalKind: "reply",
          member: "Nok",
          shop: { id: "shop-a", name: "Northlight Studio", role: "helper", owner: "Fon" },
        },
      },
    ];

    // Owner can answer both
    const ownerQs = resolveUnansweredQuestions({ asks, memberId: "nam", shop: "shop-a", access: ownerSnap });
    expect(ownerQs.every((q) => q.canOpen && q.actorKind === "you")).toBe(true);

    // Restricted helper inside hours: can answer reply, but money ask explicitly names Fon
    const helperQs = resolveUnansweredQuestions({ asks, memberId: "nam", shop: "shop-a", access: helperInsideSnap });
    expect(helperQs[0]).toMatchObject({ askId: "ask-money", actorKind: "owner_only", canOpen: false, actorLabel: "Only Fon can answer this question." });
    expect(helperQs[1]).toMatchObject({ askId: "ask-reply", actorKind: "you", canOpen: true });

    // Helper outside hours: neither ask is openable, both name Fon
    const outsideQs = resolveUnansweredQuestions({ asks, memberId: "nam", shop: "shop-a", access: helperOutsideSnap });
    expect(outsideQs.every((q) => !q.canOpen && q.actorKind === "outside_hours" && q.actorLabel.includes("Fon"))).toBe(true);

    // Helper whose chats visibility was revoked or who was removed: questions vanish immediately
    expect(resolveUnansweredQuestions({ asks, memberId: "nam", shop: "shop-a", access: helperRevokedChatsSnap })).toEqual([]);
    expect(resolveUnansweredQuestions({ asks, memberId: "nam", shop: "shop-a", access: removedHelperSnap })).toEqual([]);

    // Item 381a: a request the live service raised in Manut's chat is listed for the member who asks, by id; one of another workspace, or
    // of another member who goes by the same name, never is.
    const from = (id: string, over: Record<string, unknown>): Ask => ({ ...asks[1], bot: "buddy", item: { ...asks[1].item, id, ...over } });
    const elsewhere = { id: "shop-b", name: "Second Studio", role: "owner" as const, owner: "Fon" };
    const raised = [from("ask-nam", { memberId: "nam" }), from("ask-namesake", { memberId: "nok" }), from("ask-elsewhere", { memberId: "nam", shop: elsewhere })];
    expect(resolveUnansweredQuestions({ asks: raised, memberId: "nam", shop: "shop-a", access: ownerSnap }).map((q) => q.askId)).toEqual(["ask-nam"]);

    // Job filtering & controls immediately strip unavailable details and invalid actions
    const jobsList = [job("j-nam", "Customer reply", "nam"), job("j-ton", "Daily sales ledger", "ton")];
    expect(filterPermittedMemberJobs(jobsList, "ton", helperInsideSnap)).toEqual([]); // sales=false hides books specialist
    expect(filterPermittedMemberJobs(jobsList, "nam", helperInsideSnap).map((j) => j.id)).toEqual(["j-nam"]);
    expect(filterPermittedMemberJobs(jobsList, "nam", helperRevokedChatsSnap)).toEqual([]);
    expect(filterPermittedMemberJobs(jobsList, "nam", removedHelperSnap)).toEqual([]);

    expect(resolveMemberControls({ access: ownerSnap, historyKind: "active" })).toMatchObject({
      canMessageMember: true,
      canMessageLead: true,
      canOpenJobs: true,
      showPowers: true,
      restricted: false,
    });
    expect(resolveMemberControls({ access: helperInsideSnap, historyKind: "active" })).toMatchObject({
      canMessageMember: false,
      canMessageLead: true,
      canOpenJobs: true,
      showPowers: false,
      canManageTeam: false,
      restricted: true,
    });
    expect(resolveMemberControls({ access: removedHelperSnap, historyKind: "active" })).toMatchObject({
      canMessageMember: false,
      canMessageLead: false,
      canOpenJobs: false,
      showPowers: false,
      canManageTeam: false,
      restricted: true,
    });
  });

  it("renders MemberPageView with connected path, history label, unanswered question actor, and stripped helper controls in all 4 locales", () => {
    const history = resolveMemberHistoryState({
      memberId: "nam",
      memberDisplayName: "Nok · Customer replies",
      origin: {
        shopId: "shop-a",
        sourceChat: "buddy",
        sourceLabel: "Manut",
        messageId: "m-1",
        jobId: "job-1",
        signedMemberId: "nam",
        signedMemberName: "Nok · Customer replies",
        scrollTop: 120,
        draftText: "Draft",
        returnFocusSelector: null,
        gen: 0,
      },
      bots,
      jobs: [job("job-1", "Confirm delivery time", "pim", "working")],
      teamPaused: false,
    });
    const helperSnap = buildAccessSnapshot({
      shop: "shop-a",
      row: { id: "shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" },
      place: { hours: { from: "20:00", to: "23:00" }, mayHours: false, sees: { sales: false, chats: true } },
      nowMs: NOW,
      timeZone: "UTC",
    });
    const controls = resolveMemberControls({ access: helperSnap, historyKind: history.kind });

    const html = renderToString(
      createElement(MemberPageView, {
        member: { name: "nam", displayName: "Nok · Customer replies", role: "Customer replies", status: "idle" },
        powers: powerRows("nam"),
        jobs: { kind: "ready", value: [job("job-1", "Confirm delivery time", "nam")] },
        nowMs: NOW,
        onBack: vi.fn(),
        onMessage: vi.fn(),
        onOpenJob: vi.fn(),
        onRetry: vi.fn(),
        specialist: {
          origin: {
            shopId: "shop-a",
            sourceChat: "buddy",
            sourceLabel: "Manut",
            messageId: "m-1",
            jobId: "job-1",
            signedMemberId: "nam",
            signedMemberName: "Nok · Customer replies",
            scrollTop: 120,
            draftText: "Draft",
            returnFocusSelector: null,
            gen: 0,
          },
          history,
          controls,
          questions: [
            {
              askId: "ask-1",
              summary: "Refund 500 THB",
              actorKind: "owner_only",
              actorName: "Fon",
              actorLabel: "Only Fon can answer this question.",
              canOpen: false,
            },
          ],
          onOpenLinkedJob: vi.fn(),
          onReturnToThread: vi.fn(),
          onContactLead: vi.fn(),
        },
      }),
    );

    const text = words(html);
    expect(text).toContain("Reassigned: Nok · Customer replies signed this reply; Pim now handles this job.");
    expect(text).toContain("Main chat: Manut");
    expect(text).toContain("Only Fon can answer this question.");
    // Restricted helper outside hours sees NO owner powers, NO direct Message button, NO Open linked job, and NO clickable job button
    expect(html).not.toContain('data-testid="member-powers"');
    expect(html).not.toContain('data-testid="member-message"');
    expect(html).not.toContain('data-testid="member-linked-job"');
    expect(html).not.toContain('data-testid="member-job"');
    expect(html).toContain('data-testid="member-job-readonly"');
    expect(text.toLowerCase()).not.toContain("shop");

    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(t("member.backToThread", { thread: "Manut" })).toContain("Manut");
      expect(t("member.signedBy", { name: "Nok" })).toContain("Nok");
      expect(t("member.question.onlyOwner", { owner: "Fon" })).toContain("Fon");
      expect(t("member.history.reassigned", { from: "Nok", to: "Pim" })).toContain("Pim");
    }
  });

  it("immediately strips invalid actions and unavailable details when helper permissions refresh while MemberPageView is open", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      const permittedSnap = buildAccessSnapshot({
        shop: "shop-a",
        row: { id: "shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" },
        place: { hours: { from: "08:00", to: "18:00" }, mayHours: false, sees: { sales: true, chats: true } },
        nowMs: NOW,
        timeZone: "UTC",
      });
      const revokedSnap = buildAccessSnapshot({
        shop: "shop-a",
        row: { id: "shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" },
        place: { hours: { from: "08:00", to: "18:00" }, mayHours: false, sees: { sales: false, chats: false } },
        nowMs: NOW,
        timeZone: "UTC",
      });
      const allJobs = [job("j1", "Answer LINE inquiry", "nam")];

      const renderWith = (snap: typeof permittedSnap) => {
        const controls = resolveMemberControls({ access: snap, historyKind: "active" });
        const visibleJobs = filterPermittedMemberJobs(allJobs, "nam", snap);
        act(() => {
          root.render(
            createElement(MemberPageView, {
              member: { name: "nam", displayName: "Nok · Customer replies", role: "Customer replies", status: "working" },
              powers: powerRows("nam"),
              jobs: { kind: "ready", value: visibleJobs },
              nowMs: NOW,
              onBack: vi.fn(),
              onMessage: vi.fn(),
              onOpenJob: vi.fn(),
              onRetry: vi.fn(),
              specialist: {
                controls,
                access: snap,
                onContactLead: vi.fn(),
              },
            }),
          );
        });
      };

      renderWith(permittedSnap);
      expect(host.querySelector('[data-testid="member-job"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="member-contact-lead"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="member-powers"]')).toBeNull();

      // Permissions refresh mid-session while panel is open: chats visibility turned off
      renderWith(revokedSnap);
      expect(host.querySelector('[data-testid="member-job"]')).toBeNull();
      expect(host.querySelector('[data-testid="member-contact-lead"]')).toBeNull();
      expect(host.querySelector('[data-testid="member-restricted-note"]')?.textContent).toContain("access changed");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
