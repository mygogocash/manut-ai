// @vitest-environment jsdom
// Tests for items 384c (worker-reported desk pages and marked source lines) and 385c (open member-to-member asks):
// - Page-in-hand renders worker-reported page kind (message, facts, draft) with WAI-ARIA tablist keyboard navigation
// - Marked lines come STRICTLY from worker-reported `live.sources[].lineIds` (failing closed on null pageKind, mismatched
//   refId, empty/duplicate/out-of-bounds IDs, and supporting real worker `fact.id` values like `f1`, `f2`)
// - Lookback preserves Draft `Built from` chips and never emits self-referential chips on source pages
// - Per-page `customerMasked` never bleeds across unrelated pages; secrets + PII + credential-shaped IDs are masked
// - Member-to-member asks exclude `handoff`, preserve confirmed answers on later job cancellation, fail closed on
//   terminal/paused/skipped/unconfirmed steps, wire `aria-controls`/panel `id`, reset `openId` across jobs, and cover
//   send/post/pay/delete in the non-approval boundary notice
// - DESK_MANY_ENABLED remains strictly false until item 385d
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { REPLAY_START, WRONG_START } from "../pages/jobActions";
import type { Job } from "../runtime/mission";
import { DESK_MANY_ENABLED, isDeskManyEnabled } from "./DeskMany";
import { DeskPage } from "./DeskPage";
import { JobView } from "./JobCanvas";
import { MemberAskList } from "./MemberAskRow";
import { DESK_COPY, type DeskKey } from "./deskCopy";
import {
  cleanDeskId,
  cleanDeskText,
  deskHeadline,
  deskJobPages,
  deskMemberAsks,
  deskPageInHand,
  deskPageLines,
} from "./deskState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 30, 10, 0);
const S = NOW / 1000;

function makeLiveJob(over: Partial<Job> = {}): Job {
  return {
    id: "live-job-384c",
    title: "Reply to Ploy about shipping",
    bot: "nam",
    stage: "drafted",
    at: S,
    rev: 2,
    goal: "Prepare a reply using confirmed workspace facts.",
    again: null,
    steps: [{ stage: "drafted", at: S }],
    summary: "Prepared a reply quoting confirmed free-shipping policy.",
    draft: "Orders over ฿800 ship free and leave tomorrow morning.",
    recipients: [],
    costSatang: 15,
    tookSeconds: 12,
    trace: [
      {
        stepId: "s-msg",
        confirmedDone: true,
        tool: "messages.read",
        found: "Reading customer message",
        ms: 300,
        costSatang: 0,
        tokens: null,
        result: "pass",
        saw: "Customer •••• asked about shipping fee.\nOrder total is ฿950.",
        live: {
          kind: "read_message",
          status: "done",
          member: "nam",
          page: "message",
          refId: "msg-42",
          customerMasked: true,
        },
      },
      {
        stepId: "s-facts",
        confirmedDone: true,
        tool: "facts.read",
        found: "Reading confirmed facts",
        ms: 250,
        costSatang: 0,
        tokens: null,
        result: "pass",
        saw: "L1: Standard delivery takes 2 days.\nL2: Free shipping on orders over ฿800.\nL3: Gift wrap costs ฿50.",
        live: {
          kind: "read_facts",
          status: "done",
          member: "nam",
          page: "facts",
          refId: "facts-v1",
          customerMasked: false,
        },
      },
      {
        stepId: "s-ask-ton",
        confirmedDone: true,
        tool: "member.ask",
        found: "Checked tomorrow's dispatch slot with Ton",
        ms: 500,
        costSatang: 0,
        tokens: null,
        result: "pass",
        saw: "Nam asked Ton whether tomorrow morning dispatch is open. Ton confirmed orders placed today leave at 09:00.",
        live: {
          kind: "ask_member",
          status: "done",
          member: "nam",
          page: "member_ask",
          askedMember: "ton",
          mailMessageId: "mail-99",
          customerMasked: true,
        },
      },
      {
        stepId: "s-draft",
        confirmedDone: true,
        tool: "reply.draft",
        found: "Saving the draft",
        ms: 900,
        costSatang: 15,
        tokens: 310,
        result: "pass",
        saw: "Orders over ฿800 ship free and leave tomorrow morning.",
        live: {
          kind: "save_draft",
          status: "done",
          member: "nam",
          page: "draft",
          refId: "draft-1",
          customerMasked: true,
          sources: [
            { kind: "message", refId: "msg-42", lineIds: ["L2"], masked: true },
            { kind: "facts", refId: "facts-v1", lineIds: ["L2"], masked: true },
          ],
        },
      },
    ],
    ...over,
  };
}

describe("384c worker-reported pages, strict source line attribution, and masking", () => {
  afterEach(() => setLang("en"));

  it("fails closed on null pageKind, mismatched refId, and empty/duplicate/out-of-bounds lineIds, and matches real worker f<n> fact IDs", () => {
    // Zero sources -> zero marked lines.
    const lines = deskPageLines("Line one\nFree shipping over ฿800\nLine three", [], "facts");
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => !l.marked && l.lineId === null)).toBe(true);

    // Fail closed when pageKind is null even if sources exist.
    const nullKind = deskPageLines(
      "Line one\nLine two",
      [{ kind: "facts", refId: "facts-v1", lineIds: ["L2"], masked: true }],
      null,
    );
    expect(nullKind.every((l) => !l.marked && l.lineId === null)).toBe(true);

    // Sources pointing at another pageKind or another refId never leak marks.
    const wrongKind = deskPageLines(
      "Line one\nLine two",
      [{ kind: "message", refId: "m1", lineIds: ["L2"], masked: true }],
      "facts",
      "facts-v1",
    );
    expect(wrongKind.every((l) => !l.marked)).toBe(true);

    const wrongRef = deskPageLines(
      "Line one\nLine two",
      [{ kind: "message", refId: "msg-1", lineIds: ["L2"], masked: true }],
      "message",
      "msg-2",
    );
    expect(wrongRef.every((l) => !l.marked)).toBe(true);

    // Worker fact IDs (`f1`, `f2`) match 1-based lines cleanly, while empty/duplicate/OOB IDs do not inflate counts.
    const factLines = deskPageLines(
      "Standard delivery 2 days.\nFree shipping over ฿800.\nGift wrap ฿50.",
      [{ kind: "facts", refId: "facts-v1", lineIds: ["", "  ", "f2", "f2", "f99"], masked: true }],
      "facts",
      "facts-v1",
    );
    expect(factLines.map((l) => l.marked)).toEqual([false, true, false]);
    expect(factLines[1].lineId).toBe("f2");
  });

  it("marks ONLY exact reported lines, keeps Draft Built-from chips in lookback, omits self-referential chips, and scopes customerMasked per page", () => {
    const job = makeLiveJob();
    const pages = deskJobPages(job);
    expect(pages.map((p) => p.pageKind)).toEqual(["message", "facts", "member_ask", "draft"]);
    expect(pages.find((p) => p.pageKind === "facts")?.hasMarkedLines).toBe(true);
    expect(pages.find((p) => p.pageKind === "message")?.hasMarkedLines).toBe(true);
    expect(pages.find((p) => p.pageKind === "draft")?.hasMarkedLines).toBe(false);

    // Looking back at Confirmed facts (index 1) marks strictly L2, has customerMasked=false (no bleed), and ZERO self-referential Built-from chips.
    const factsPage = deskPageInHand(job, "Nam", 1);
    expect(factsPage.mode).toBe("lookback");
    expect(factsPage.pageKind).toBe("facts");
    expect(factsPage.pageKindLabel).toBe("Confirmed facts");
    expect(factsPage.customerMasked).toBe(false);
    expect(factsPage.lines.map((l) => l.marked)).toEqual([false, true, false]);
    expect(factsPage.lines[1].lineId).toBe("L2");
    expect(factsPage.sources).toHaveLength(0);

    // Looking back at Draft reply (index 3) preserves its actual Built-from input chips (message + facts).
    const draftLookback = deskPageInHand(job, "Nam", 3);
    expect(draftLookback.sources.map((s) => s.kind)).toEqual(["message", "facts"]);
    expect(draftLookback.sources.map((s) => s.lineIds)).toEqual([["L2"], ["L2"]]);

    // Live/done view also preserves Built-from chips and never bleeds customerMasked from earlier steps when the active step is unmasked.
    const unmaskedDraftJob = makeLiveJob({
      trace: makeLiveJob().trace.map((step) =>
        step.stepId === "s-draft" ? { ...step, live: { ...step.live!, customerMasked: false } } : step,
      ),
    });
    const liveDraft = deskPageInHand(unmaskedDraftJob, "Nam", null);
    expect(liveDraft.customerMasked).toBe(false);
    expect(liveDraft.sources.map((s) => s.kind)).toEqual(["message", "facts"]);

    // Order-independent source dedupe + out-of-bounds/empty lineId pruning prevent inflated "{n} marked" chip counts.
    const noisyJob = makeLiveJob({
      trace: makeLiveJob().trace.map((step) =>
        step.stepId === "s-draft"
          ? {
              ...step,
              live: {
                ...step.live!,
                sources: [
                  { kind: "facts", refId: "facts-v1", lineIds: ["", "  ", "L2", "L2", "L99"], masked: true },
                  { kind: "facts", refId: "facts-v1", lineIds: ["L99", "L2"], masked: true },
                ],
              },
            }
          : step,
      ),
    });
    const noisyDraft = deskPageInHand(noisyJob, "Nam", null);
    expect(noisyDraft.sources).toHaveLength(1);
    expect(noisyDraft.sources[0].lineIds).toEqual(["L2"]);
  });

  it("keeps distinct refId pages separate so cross-document marks never leak", () => {
    const twoMsgJob = makeLiveJob({
      trace: [
        {
          stepId: "s-msg-1",
          confirmedDone: true,
          tool: "messages.read",
          found: "Reading first message",
          ms: 100,
          costSatang: 0,
          tokens: null,
          result: "pass",
          saw: "First msg line 1\nFirst msg line 2",
          live: { kind: "read_message", status: "done", member: "nam", page: "message", refId: "msg-1", customerMasked: true },
        },
        {
          stepId: "s-msg-2",
          confirmedDone: true,
          tool: "messages.read",
          found: "Reading second message",
          ms: 100,
          costSatang: 0,
          tokens: null,
          result: "pass",
          saw: "Second msg line 1\nSecond msg line 2",
          live: { kind: "read_message", status: "done", member: "nam", page: "message", refId: "msg-2", customerMasked: true },
        },
        {
          stepId: "s-draft",
          confirmedDone: true,
          tool: "reply.draft",
          found: "Saving draft",
          ms: 100,
          costSatang: 5,
          tokens: 100,
          result: "pass",
          saw: "Draft body",
          live: {
            kind: "save_draft",
            status: "done",
            member: "nam",
            page: "draft",
            refId: "draft-1",
            customerMasked: false,
            sources: [{ kind: "message", refId: "msg-1", lineIds: ["L2"], masked: true }],
          },
        },
      ],
    });
    const pages = deskJobPages(twoMsgJob);
    expect(pages.map((p) => p.key)).toEqual(["message:msg-1", "message:msg-2", "draft"]);
    expect(pages.find((p) => p.key === "message:msg-1")?.hasMarkedLines).toBe(true);
    expect(pages.find((p) => p.key === "message:msg-2")?.hasMarkedLines).toBe(false);
    expect(deskPageInHand(twoMsgJob, "Nam", 0).lines.map((l) => l.marked)).toEqual([false, true]);
    expect(deskPageInHand(twoMsgJob, "Nam", 1).lines.map((l) => l.marked)).toEqual([false, false]);
  });

  it("strips PII (email, Thai phone, Thai national ID, Luhn card) and blocks credential-shaped IDs in cleanDeskText / cleanDeskId", () => {
    const email = "ploy.buyer@example.com";
    const thaiPhone = "081-234-5678";
    const thaiId = "1101700203450"; // valid Thai 13-digit checksum (sum=144, mod 11=1, check=0)
    const luhnCard = ["4111", "1111", "1111", "1111"].join("-");
    const syntheticKey = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    const awsLike = ["AKIA", "IOSFODNN7EXAMPLE"].join("");

    const cleaned = cleanDeskText(`Contact ${email} or ${thaiPhone}, ID ${thaiId}, card ${luhnCard}, key ${syntheticKey}`);
    expect(cleaned).not.toContain(email);
    expect(cleaned).not.toContain(thaiPhone);
    expect(cleaned).not.toContain(thaiId);
    expect(cleaned).not.toContain(luhnCard);
    expect(cleaned).not.toContain(syntheticKey);

    expect(cleanDeskId("facts-v1")).toBe("facts-v1");
    expect(cleanDeskId(syntheticKey)).toBeNull();
    expect(cleanDeskId(awsLike)).toBeNull();
    expect(cleanDeskId(email)).toBeNull();
    expect(cleanDeskId("   ")).toBeNull();
  });

  it("never self-marks live read_facts, fails closed on missing/unmatched refId, scrubs secret refIds from page keys, and aligns liveStepIndex", () => {
    // 1. Live working read_facts step reporting its own sources must NEVER self-mark "Used in reply" before a draft exists.
    const liveFactsJob = makeLiveJob({
      stage: "working",
      draft: undefined,
      trace: [
        {
          stepId: "s-facts-live",
          confirmedDone: false,
          tool: "facts.read",
          found: "Reading confirmed facts",
          ms: 150,
          costSatang: 0,
          tokens: null,
          result: "running",
          saw: "L1: Delivery 2 days.\nL2: Free shipping over ฿800.",
          live: {
            kind: "read_facts",
            status: "running",
            member: "nam",
            page: "facts",
            refId: "facts-v1",
            customerMasked: false,
            sources: [{ kind: "facts", refId: "facts-v1", lineIds: ["f2"], masked: true }],
          },
        },
      ],
    });
    const liveFactsPage = deskPageInHand(liveFactsJob, "Nam", null);
    expect(liveFactsPage.lines.every((l) => !l.marked)).toBe(true);
    expect(liveFactsPage.sources).toHaveLength(0);

    // 2. Strict refId fail-closed: missing pageRefId never wildcards a specified sourceRefId, and findTargetPage never falls back to another doc.
    const missingPageRef = deskPageLines(
      "Line 1\nLine 2",
      [{ kind: "message", refId: "msg-1", lineIds: ["L2"], masked: true }],
      "message",
      null,
    );
    expect(missingPageRef.every((l) => !l.marked)).toBe(true);

    const unmatchedRefJob = makeLiveJob({
      trace: [
        {
          stepId: "s-msg-1",
          confirmedDone: true,
          tool: "messages.read",
          found: "Read msg-1",
          ms: 100,
          costSatang: 0,
          tokens: null,
          result: "pass",
          saw: "Msg 1 line 1\nMsg 1 line 2",
          live: { kind: "read_message", status: "done", member: "nam", page: "message", refId: "msg-1", customerMasked: true },
        },
        {
          stepId: "s-draft",
          confirmedDone: true,
          tool: "reply.draft",
          found: "Saved draft",
          ms: 100,
          costSatang: 5,
          tokens: 80,
          result: "pass",
          saw: "Draft reply",
          live: {
            kind: "save_draft",
            status: "done",
            member: "nam",
            page: "draft",
            refId: "draft-1",
            customerMasked: false,
            sources: [{ kind: "message", refId: "msg-other", lineIds: ["L2"], masked: true }],
          },
        },
      ],
    });
    const unmatchedDraft = deskPageInHand(unmatchedRefJob, "Nam", null);
    expect(unmatchedDraft.sources).toHaveLength(1);
    expect(unmatchedDraft.sources[0].targetStepIndex).toBeNull();

    // 3. Secret/PII refId on multi-doc page is scrubbed from both `refId` and `key` (never leaks into data-testid).
    const secretRef = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    const secretRefJob = makeLiveJob({
      trace: [
        {
          stepId: "s-m1",
          confirmedDone: true,
          tool: "messages.read",
          found: "Read 1",
          ms: 50,
          costSatang: 0,
          tokens: null,
          result: "pass",
          saw: "One",
          live: { kind: "read_message", status: "done", member: "nam", page: "message", refId: "msg-ok", customerMasked: true },
        },
        {
          stepId: "s-m2",
          confirmedDone: true,
          tool: "messages.read",
          found: "Read 2",
          ms: 50,
          costSatang: 0,
          tokens: null,
          result: "pass",
          saw: "Two",
          live: { kind: "read_message", status: "done", member: "nam", page: "message", refId: secretRef, customerMasked: true },
        },
      ],
    });
    const scrubbedPages = deskJobPages(secretRefJob);
    expect(scrubbedPages.map((p) => p.key)).toEqual(["message:msg-ok", "message:1"]);
    expect(scrubbedPages[1].refId).toBeNull();
    expect(scrubbedPages.every((p) => !p.key.includes(secretRef))).toBe(true);

    // 4. Stage-aware liveStepIndex alignment: lookback's liveStepIndex always matches live view's activeStepIndex.
    const workingWithDraftAndLaterSaw = makeLiveJob({
      stage: "working",
      draft: "Earlier draft text",
      trace: [
        ...makeLiveJob().trace,
        {
          stepId: "s-check-after",
          confirmedDone: false,
          tool: "facts.read",
          found: "Re-checking facts",
          ms: 80,
          costSatang: 0,
          tokens: null,
          result: "running",
          saw: "Latest live snapshot",
          live: { kind: "read_facts", status: "running", member: "nam", page: "facts", refId: "facts-v2", customerMasked: false },
        },
      ],
    });
    const liveView = deskPageInHand(workingWithDraftAndLaterSaw, "Nam", null);
    const lookbackView = deskPageInHand(workingWithDraftAndLaterSaw, "Nam", 0);
    expect(lookbackView.liveStepIndex).toBe(liveView.liveStepIndex);
    expect(liveView.liveStepIndex).toBe(4);
  });

  it("keeps DESK_MANY_ENABLED strictly false and keeps 5-locale deskCopy keys free of unused open/hide keys", () => {
    expect(DESK_MANY_ENABLED).toBe(false);
    expect(isDeskManyEnabled()).toBe(false);
    const keys = Object.keys(DESK_COPY.en) as DeskKey[];
    expect(keys).not.toContain("desk.memberAsk.open");
    expect(keys).not.toContain("desk.memberAsk.hide");
    expect(DESK_COPY.en["desk.memberAsk.notApproval"]).toContain("deleting");
    expect(DESK_COPY.th["desk.memberAsk.notApproval"]).toContain("ลบ");
  });
});

describe("385c member-to-member asks shown in the open & A11y keyboard navigation", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    setLang("en");
  });

  it("excludes Lane A handoff steps, preserves confirmed answers on cancelled jobs, and closes unconfirmed/skipped asks on terminal or paused stages", () => {
    // 1. Handoff with askedMember must NEVER appear as a member-to-member question.
    const handoffJob = makeLiveJob({
      stage: "working",
      trace: [
        {
          stepId: "step:handoff",
          confirmedDone: true,
          tool: "worker.handoff",
          found: "Passing to Pim",
          ms: 50,
          costSatang: 0,
          tokens: null,
          result: "pass",
          live: {
            kind: "handoff",
            status: "done",
            member: "nam",
            askedMember: "pim",
            customerMasked: false,
          },
        },
      ],
    });
    expect(deskMemberAsks(handoffJob)).toHaveLength(0);

    // 2. Confirmed answered ask stays "done" even if a later step cancels the job.
    const confirmedThenCancelled = makeLiveJob({
      stage: "cancelled",
      trace: [
        {
          stepId: "ask-done",
          confirmedDone: true,
          tool: "member.ask",
          found: "Checked slot with Ton",
          ms: 200,
          costSatang: 0,
          tokens: null,
          result: "pass",
          live: {
            kind: "ask_member",
            status: "done",
            member: "nam",
            page: "member_ask",
            askedMember: "ton",
            customerMasked: false,
          },
        },
      ],
    });
    expect(deskMemberAsks(confirmedThenCancelled)[0].status).toBe("done");

    // 3. Malformed step (confirmedDone:true but live.status !== "done") fails closed.
    const malformed = makeLiveJob({
      stage: "working",
      trace: [
        {
          stepId: "ask-bad",
          confirmedDone: true,
          tool: "member.ask",
          found: "Waiting on Ton",
          ms: 100,
          costSatang: 0,
          tokens: null,
          result: "pass",
          live: {
            kind: "ask_member",
            status: "waiting",
            member: "nam",
            page: "member_ask",
            askedMember: "ton",
            customerMasked: false,
          },
        },
      ],
    });
    expect(deskMemberAsks(malformed)[0].status).toBe("waiting");

    // 4. Unconfirmed asks on failed / paused / drafted / sent jobs never stay stuck "Waiting for Ton"; skipped steps are stopped.
    const unconfirmedStep = {
      stepId: "ask-1",
      confirmedDone: false,
      tool: "member.ask",
      found: "Asking Ton for dispatch slot",
      ms: 200,
      costSatang: 0,
      tokens: null,
      result: "pass" as const,
      live: {
        kind: "ask_member" as const,
        status: "waiting" as const,
        member: "nam",
        page: "member_ask" as const,
        askedMember: "ton",
        mailMessageId: "mail-100",
        customerMasked: true,
      },
    };
    expect(deskMemberAsks(makeLiveJob({ stage: "working", trace: [unconfirmedStep] }))[0].status).toBe("waiting");
    for (const nonActiveStage of ["cancelled", "failed", "paused", "drafted", "sent", "checked", "unconfirmed", "partly"] as const) {
      expect(deskMemberAsks(makeLiveJob({ stage: nonActiveStage, trace: [unconfirmedStep] }))[0].status).toBe("stopped");
    }
    expect(
      deskMemberAsks(makeLiveJob({ stage: "working", trace: [{ ...unconfirmedStep, result: "skipped" }] }))[0].status,
    ).toBe("stopped");

    // 5. Defense-in-depth: secrets, PII, and credential-shaped IDs are masked/scrubbed across summary, detail, and mailMessageId.
    const syntheticKey = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    const secretAsk = makeLiveJob({
      stage: "working",
      trace: [
        {
          ...unconfirmedStep,
          found: `Shared ${syntheticKey} with ploy@example.com`,
          saw: `Header Authorization: Bearer ${syntheticKey} for 081-234-5678`,
          live: { ...unconfirmedStep.live, mailMessageId: syntheticKey },
        },
      ],
    });
    const maskedAsks = deskMemberAsks(secretAsk);
    expect(maskedAsks[0].summary).not.toContain(syntheticKey);
    expect(maskedAsks[0].summary).not.toContain("ploy@example.com");
    expect(maskedAsks[0].detail).not.toContain(syntheticKey);
    expect(maskedAsks[0].detail).not.toContain("081-234-5678");
    expect(maskedAsks[0].mailMessageId).toBeNull();
  });

  it("renders one line with two faces, aria-controls/panel id, masked member fallback names, non-approval boundary, and resets open state across jobs", () => {
    const job = makeLiveJob();
    const asks = deskMemberAsks(job);
    const openedSteps: number[] = [];
    const closedCount: number[] = [];
    const names: Record<string, string> = { nam: "Nam", ton: "Ton", pim: "Pim" };

    act(() =>
      root.render(
        <MemberAskList
          key="job-1"
          asks={asks}
          nameOf={(id) => names[id] ?? id}
          onOpenStep={(idx) => openedSteps.push(idx)}
          onCloseStep={() => closedCount.push(1)}
        />,
      ),
    );

    const toggle = q("desk-member-ask-toggle")!;
    expect(q("desk-member-ask")).not.toBeNull();
    expect(q("desk-member-ask-who")?.textContent).toBe("Nam asked Ton");
    expect(q("desk-member-ask-status")?.textContent).toBe("Answered");
    const controlsId = toggle.getAttribute("aria-controls");
    expect(controlsId).toBeTruthy();
    expect(q("desk-member-ask-body")).toBeNull();

    // Expanding opens what was said with matching panel id and covers sending/posting/paying/deleting.
    act(() => toggle.click());
    const body = q("desk-member-ask-body")!;
    expect(body).not.toBeNull();
    expect(body.id).toBe(controlsId);
    expect(q("desk-member-ask-said")?.textContent).toContain("Ton confirmed orders placed today leave at 09:00.");
    expect(q("desk-member-ask-boundary")?.textContent).toContain("never approve sending, posting, paying, or deleting");
    expect(openedSteps).toEqual([2]);

    // Collapsing calls onCloseStep cleanly.
    act(() => toggle.click());
    expect(q("desk-member-ask-body")).toBeNull();
    expect(closedCount).toHaveLength(1);

    // Re-expand, then switch jobs via key -> resets openId cleanly (never leaks pre-expanded row across jobs).
    act(() => toggle.click());
    expect(q("desk-member-ask-body")).not.toBeNull();
    act(() =>
      root.render(
        <MemberAskList
          key="job-2"
          asks={asks}
          nameOf={(id) => names[id] ?? id}
        />,
      ),
    );
    expect(q("desk-member-ask-body")).toBeNull();

    // Unlisted member name carrying a secret/PII is masked before rendering in "{from} asked {to}".
    const syntheticKey = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    act(() =>
      root.render(
        <MemberAskList
          key="job-3"
          asks={asks}
          nameOf={(id) => (id === "ton" ? `Ton ${syntheticKey} ton@example.com` : "Nam")}
        />,
      ),
    );
    expect(q("desk-member-ask-who")?.textContent).not.toContain(syntheticKey);
    expect(q("desk-member-ask-who")?.textContent).not.toContain("ton@example.com");
  });

  it("supports WAI-ARIA tablist keyboard navigation (ArrowRight/ArrowLeft/Home/End) and sr-only mark cue on DeskPage", () => {
    const job = makeLiveJob();
    const page = deskPageInHand(job, "Nam", null);
    const headline = deskHeadline(job, [], "Nam", page);
    const selected: number[] = [];
    let backCalls = 0;

    act(() =>
      root.render(
        <DeskPage
          job={job}
          page={page}
          headline={headline}
          onSelectStep={(idx) => selected.push(idx)}
          onBackToNow={() => {
            backCalls += 1;
          }}
        />,
      ),
    );

    const tablist = q("desk-page-tabs")!;
    expect(tablist.getAttribute("role")).toBe("tablist");
    const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(4);
    // Draft (index 3) is active -> aria-selected="true", tabIndex=0; others tabIndex=-1.
    expect(tabs[3].getAttribute("aria-selected")).toBe("true");
    expect(tabs[3].tabIndex).toBe(0);
    expect(tabs[0].tabIndex).toBe(-1);
    // Marked tabs include sr-only text alongside decorative dot.
    expect(tabs[1].querySelector(".vh")?.textContent).toBe("has marked lines");

    // ArrowLeft from Draft (3) moves to Member ask (2); Home jumps to Message (0); End jumps back to Draft (calls onBackToNow).
    act(() => {
      tabs[3].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    });
    expect(selected).toEqual([2]);

    act(() => {
      tabs[2].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
    });
    expect(selected).toEqual([2, 0]);

    act(() => {
      tabs[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    });
    expect(backCalls).toBe(1);
  });

  it("renders 384c source chips on Draft, omits self-referential chips on Facts lookback, and renders 385c member ask in JobView", () => {
    const noop = () => {};
    const job = makeLiveJob();
    const baseProps = {
      load: { kind: "ready" as const, value: job },
      kind: "job" as const,
      onKind: noop,
      who: "Nam",
      nowMs: NOW,
      onClose: noop,
      onNeeds: noop,
      onPauseAll: noop,
      openStep: 1,
      onStep: noop,
      onLookbackStep: noop,
      allSteps: false,
      onAllSteps: noop,
      hood: false,
      onHood: noop,
      panel: null,
      onPanel: noop,
      wrong: WRONG_START,
      onWrong: noop,
      onTell: noop,
      onRemember: noop,
      replay: REPLAY_START,
      onReplay: noop,
      onOpenReplay: noop,
      onAsk: async () => true,
      onCopy: noop,
      copy: "idle" as const,
      onCopyDraft: noop,
      copyDraft: "idle" as const,
      memberNameOf: (id: string) => (id === "ton" ? "Ton" : id === "nam" ? "Nam" : id),
    };

    // Live Draft view: shows Built-from source chips + page tabs + member ask.
    const liveHtml = renderToStaticMarkup(<JobView {...baseProps} lookbackStep={null} />);
    expect(liveHtml).toContain('data-testid="desk-page-tabs"');
    expect(liveHtml).toContain('data-testid="desk-sources"');
    expect(liveHtml).toContain('data-source-kind="message"');
    expect(liveHtml).toContain('data-source-kind="facts"');
    expect(liveHtml).toContain('data-testid="desk-member-ask"');
    expect(liveHtml).toContain("Nam asked Ton");

    // Facts lookback view (step 1): marks L2 cleanly and does NOT render a self-referential Built-from chip.
    const factsHtml = renderToStaticMarkup(<JobView {...baseProps} lookbackStep={1} />);
    expect(factsHtml).toContain('data-testid="desk-used-line"');
    expect(factsHtml).toContain("Free shipping on orders over ฿800.");
    expect(factsHtml).not.toContain('data-testid="desk-sources"');
  });
});
