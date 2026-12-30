// @vitest-environment jsdom
// Tests for items 384c (worker-reported desk pages and marked source lines) and 385c (open member-to-member asks):
// - Page-in-hand renders worker-reported page kind (message, facts, draft) and lets the owner switch pages
// - Marked lines come STRICTLY from worker-reported `live.sources[].lineIds` (never guessed when absent)
// - Customer-masked badge shows when `live.customerMasked === true`
// - Member-to-member asks render one line with two faces ("Nam asked Ton"), expand to show what was said,
//   fail closed when `confirmedDone` is false/absent, and state that team messages never approve sends/posts/payments
// - DESK_MANY_ENABLED remains strictly false until item 385d
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { REPLAY_START, WRONG_START } from "../pages/jobActions";
import type { Job } from "../runtime/mission";
import { DESK_MANY_ENABLED, isDeskManyEnabled } from "./DeskMany";
import { JobView } from "./JobCanvas";
import { MemberAskList } from "./MemberAskRow";
import { deskJobPages, deskMemberAsks, deskPageInHand, deskPageLines } from "./deskState";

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

describe("384c worker-reported pages and strict source line attribution", () => {
  afterEach(() => setLang("en"));

  it("never marks any line when the worker reported no sources (zero guesswork)", () => {
    const lines = deskPageLines("Line one\nFree shipping over ฿800\nLine three", [], "facts");
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => !l.marked && l.lineId === null)).toBe(true);

    // Sources pointing at another page kind never leak marks onto this page.
    const wrongKind = deskPageLines(
      "Line one\nLine two",
      [{ kind: "message", refId: "m1", lineIds: ["L2"], masked: true }],
      "facts",
    );
    expect(wrongKind.every((l) => !l.marked)).toBe(true);
  });

  it("marks ONLY the exact lines named in worker-reported live.sources[].lineIds", () => {
    const job = makeLiveJob();
    const pages = deskJobPages(job);
    expect(pages.map((p) => p.pageKind)).toEqual(["message", "facts", "member_ask", "draft"]);
    expect(pages.find((p) => p.pageKind === "facts")?.hasMarkedLines).toBe(true);
    expect(pages.find((p) => p.pageKind === "draft")?.hasMarkedLines).toBe(false);

    // Looking back at the facts page (index 1) marks strictly line 2 ("L2") from the draft step's reported sources.
    const factsPage = deskPageInHand(job, "Nam", 1);
    expect(factsPage.mode).toBe("lookback");
    expect(factsPage.pageKind).toBe("facts");
    expect(factsPage.pageKindLabel).toBe("Confirmed facts");
    expect(factsPage.lines.map((l) => l.marked)).toEqual([false, true, false]);
    expect(factsPage.lines[1].lineId).toBe("L2");

    // Looking back at the customer message page (index 0) marks strictly line 2 ("L2") and preserves customerMasked.
    const msgPage = deskPageInHand(job, "Nam", 0);
    expect(msgPage.pageKind).toBe("message");
    expect(msgPage.customerMasked).toBe(true);
    expect(msgPage.lines.map((l) => l.marked)).toEqual([false, true]);
  });

  it("keeps DESK_MANY_ENABLED strictly false on the stacked 384c+385c branch", () => {
    expect(DESK_MANY_ENABLED).toBe(false);
    expect(isDeskManyEnabled()).toBe(false);
  });
});

describe("385c member-to-member asks shown in the open", () => {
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

  it("extracts peer asks fail-closed: unconfirmed steps stay working/waiting and never report done", () => {
    const unconfirmed = makeLiveJob({
      stage: "working",
      trace: [
        {
          stepId: "ask-1",
          confirmedDone: false,
          tool: "member.ask",
          found: "Asking Ton for dispatch slot",
          ms: 200,
          costSatang: 0,
          tokens: null,
          result: "pass",
          live: {
            kind: "ask_member",
            status: "waiting",
            member: "nam",
            page: "member_ask",
            askedMember: "ton",
            mailMessageId: "mail-100",
            customerMasked: true,
          },
        },
      ],
    });
    const asks = deskMemberAsks(unconfirmed);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({
      fromMember: "nam",
      toMember: "ton",
      status: "waiting",
      mailMessageId: "mail-100",
    });

    // Stopped job never leaves a peer ask looking active.
    const stopped = makeLiveJob({
      stage: "cancelled",
      trace: unconfirmed.trace,
    });
    expect(deskMemberAsks(stopped)[0].status).toBe("stopped");

    // Defense-in-depth: secret-like tokens in member-ask summary/detail are masked before render.
    const syntheticKey = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    const secretAsk = makeLiveJob({
      stage: "working",
      trace: [
        {
          ...unconfirmed.trace[0],
          found: `Shared ${syntheticKey}`,
          saw: `Header Authorization: Bearer ${syntheticKey}`,
        },
      ],
    });
    const maskedAsks = deskMemberAsks(secretAsk);
    expect(maskedAsks[0].summary).not.toContain(syntheticKey);
    expect(maskedAsks[0].detail).not.toContain(syntheticKey);
  });

  it("renders one line with two faces and toggles open what was said with a non-approval note", () => {
    const job = makeLiveJob();
    const asks = deskMemberAsks(job);
    const openedSteps: number[] = [];
    const names: Record<string, string> = { nam: "Nam", ton: "Ton", pim: "Pim" };

    act(() =>
      root.render(
        <MemberAskList
          asks={asks}
          nameOf={(id) => names[id] ?? id}
          onOpenStep={(idx) => openedSteps.push(idx)}
        />,
      ),
    );

    expect(q("desk-member-ask")).not.toBeNull();
    expect(q("desk-member-ask-who")?.textContent).toBe("Nam asked Ton");
    expect(q("desk-member-ask-status")?.textContent).toBe("Answered");
    const faces = q("desk-member-ask-faces")!;
    expect(faces.querySelector('[data-face="nam"]')).not.toBeNull();
    expect(faces.querySelector('[data-face="ton"]')).not.toBeNull();
    expect(q("desk-member-ask-body")).toBeNull();

    // Expanding opens what was said and fires onOpenStep to inspect the page in hand.
    act(() => q("desk-member-ask-toggle")!.click());
    expect(q("desk-member-ask-body")).not.toBeNull();
    expect(q("desk-member-ask-said")?.textContent).toContain("Ton confirmed orders placed today leave at 09:00.");
    expect(q("desk-member-ask-boundary")?.textContent).toContain("never approve sending, posting, or paying");
    expect(openedSteps).toEqual([2]);

    // Clicking again collapses cleanly.
    act(() => q("desk-member-ask-toggle")!.click());
    expect(q("desk-member-ask-body")).toBeNull();
  });

  it("renders 384c source chips, page tabs, marked lines, and 385c member ask together inside JobView", () => {
    const noop = () => {};
    const job = makeLiveJob();
    const html = renderToStaticMarkup(
      <JobView
        load={{ kind: "ready", value: job }}
        kind="job"
        onKind={noop}
        who="Nam"
        nowMs={NOW}
        onClose={noop}
        onNeeds={noop}
        onPauseAll={noop}
        openStep={1}
        onStep={noop}
        lookbackStep={1}
        onLookbackStep={noop}
        allSteps={false}
        onAllSteps={noop}
        hood={false}
        onHood={noop}
        panel={null}
        onPanel={noop}
        wrong={WRONG_START}
        onWrong={noop}
        onTell={noop}
        onRemember={noop}
        replay={REPLAY_START}
        onReplay={noop}
        onOpenReplay={noop}
        onAsk={async () => true}
        onCopy={noop}
        copy="idle"
        onCopyDraft={noop}
        copyDraft="idle"
        memberNameOf={(id) => (id === "ton" ? "Ton" : id === "nam" ? "Nam" : id)}
      />,
    );

    expect(html).toContain('data-testid="desk-page-tabs"');
    expect(html).toContain('data-testid="desk-page-tab-message"');
    expect(html).toContain('data-testid="desk-page-tab-facts"');
    expect(html).toContain('data-testid="desk-page-tab-draft"');
    expect(html).toContain('data-testid="desk-used-line"');
    expect(html).toContain("Free shipping on orders over ฿800.");
    expect(html).toContain('data-testid="desk-sources"');
    expect(html).toContain('data-testid="desk-member-ask"');
    expect(html).toContain("Nam asked Ton");
  });
});
