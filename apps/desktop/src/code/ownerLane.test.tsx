// A lane in the owner's view (item 251b, src/code/ownerLane.tsx): which header is the owner's, the lane's body in each view drawn from
// props, and the promise of the design ("A switch changes no ask", docs/code-editor.md): the step's flow is drawn in both views, in the
// same place, so a change of view finds it where it was and an ask that waits keeps waiting in approval-core. The header's own pieces
// are drawn from live stores, so e2e/lane-owner.spec.ts walks them in a browser; this file holds what a node test can check.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codeView, resetCodeView, setCodeView } from "./codeView";
import { LaneSplitView, ownerLane } from "./ownerLane";
import { ReviewFlow, type FlowHost } from "./Review";
import { resetReviewAsks, reviewAskRecord } from "./reviewAsk";
import { pressStep } from "./LaneStep";
import type { ReviewAsk, ReviewDone } from "./source";
import { CODE_VIEWS, showsCode, type CodeView } from "./viewChoice";

const WT = "/home/you/.manut/lanes/shop/promptpay-qr";
const ASK: ReviewAsk = {
  id: "0123456789abcdef0123456789abcdef",
  kind: "open",
  source: "github",
  repo: "you/shop",
  remote: "origin",
  from: "",
  branch: "kit/promptpay-qr",
  base: "main",
  head: "a".repeat(40),
  commits: 2,
  uncommitted: 0,
  title: "PromptPay QR",
  body: "- Draw the QR",
  number: 0,
  url: "",
  method: "",
  subject: "",
  message: "",
  dropped: 0,
};
const DONE: ReviewDone = { outcome: "opened", pushed: true, url: "https://github.com/you/shop/pull/12", number: 12, step: "", error: "" };
/** A stand-in shell that records what it was asked, as LaneStep.test.tsx's does. */
const shell = () => ({
  reviewDraft: vi.fn(async (_w: string) => ({ branch: "kit/promptpay-qr", base: "main", commits: ["Draw the QR"], count: 1 })),
  reviewAsk: vi.fn(async (_w: string, _t: string, _b: string) => ASK),
  reviewMerge: vi.fn(async () => ASK),
  reviewSettle: vi.fn(async (_id: string, _yes: boolean): Promise<ReviewDone> => DONE),
  reviewWithdraw: vi.fn(async (_id: string) => undefined),
  laneDiff: vi.fn(async () => null),
} satisfies FlowHost);
const settle = () => new Promise((r) => setTimeout(r, 0));

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  resetCodeView();
  resetReviewAsks();
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetCodeView();
});

describe("which header is the owner's lane header", () => {
  it("is a lane's in the owner's view, and no other: a lane in the developer's view, or any session that is not a lane, is drawn as it always was", () => {
    expect(ownerLane("owner", true)).toBe(true);
    expect(ownerLane("developer", true)).toBe(false);
    expect(ownerLane("owner", false)).toBe(false);
    expect(ownerLane("developer", false)).toBe(false);
  });

  it("names the two views and says only the developer's draws the code", () => {
    expect([...CODE_VIEWS]).toEqual(["owner", "developer"]);
    expect(showsCode("developer")).toBe(true);
    expect(showsCode("owner")).toBe(false);
  });
});

describe("a lane's body, drawn from props", () => {
  const part = (name: string, key?: string) => <i data-part={name} key={key} />;
  const body = (view: CodeView, paneOff = false) => (
    <LaneSplitView view={view} paneOff={paneOff} top={part("top", "lane-1")} chat={part("chat")} edge={part("edge")} pane={part("pane")} />
  );
  const parts = (markup: string) => [...markup.matchAll(/data-part="([a-z]+)"/g)].map((m) => m[1]);

  it("has the step over the conversation and, beside it, the handle and the pane in the developer's view", () => {
    const markup = renderToStaticMarkup(body("developer"));
    expect(parts(markup)).toEqual(["top", "chat", "edge", "pane"]);
    expect(markup).toContain('class="ss-lane" data-testid="session-lane" data-code-view="developer"');
    // the step is above the body, and the conversation, the handle and the pane are in it
    expect(markup.indexOf('data-part="top"')).toBeLessThan(markup.indexOf('class="ss-lane-body"'));
    expect(markup.indexOf('class="ss-lane-body"')).toBeLessThan(markup.indexOf('data-part="chat"'));
  });

  it("has the conversation alone in the owner's view: no handle, no pane, even when it is given both", () => {
    const markup = renderToStaticMarkup(body("owner"));
    expect(parts(markup)).toEqual(["top", "chat"]);
    expect(markup).toContain('data-code-view="owner"');
    expect(markup).not.toContain('data-part="edge"');
    expect(markup).not.toContain('data-part="pane"');
  });

  it("has the conversation alone, in the developer's view too, while the pane is folded away or the lane is in its own window", () => {
    expect(parts(renderToStaticMarkup(body("developer", true)))).toEqual(["top", "chat"]);
  });

  it("draws no pane for the owner's view whatever else is said, and a pane for the developer's only while it is wanted", () => {
    for (const view of CODE_VIEWS)
      for (const paneOff of [false, true]) expect(parts(renderToStaticMarkup(body(view, paneOff))).includes("pane"), `${view} ${paneOff}`).toBe(view === "developer" && !paneOff);
  });

  it("draws nothing for a lane that has no step, in either view", () => {
    for (const view of CODE_VIEWS) {
      const markup = renderToStaticMarkup(<LaneSplitView view={view} paneOff={false} top={false} chat={part("chat")} edge={part("edge")} pane={part("pane")} />);
      expect(parts(markup)[0], view).toBe("chat");
    }
  });

  // React keeps a part by its position among its siblings, its type and its key. The step (`LaneTop`) holds the flow that holds an ask
  // that waits, and its unmount takes that ask back, so a switch must leave it where it was: the same element, the same slot, and the
  // conversation beside it in the same slot as well.
  it("keeps the step and the conversation at the same place, with the same type and key, when the view changes", () => {
    const tree = (view: CodeView) => LaneSplitView({ view, paneOff: false, top: part("top", "lane-1"), chat: part("chat"), edge: part("edge"), pane: part("pane") }) as ReactElement<{ children: ReactNode[] }>;
    const slots = (view: CodeView) => {
      const root = tree(view);
      const [top, rest] = root.props.children as [ReactElement, ReactElement<{ children: ReactNode[] }>];
      const [chat, side] = rest.props.children as [ReactElement, ReactNode];
      return { rootType: root.type, top, bodyType: rest.type, chat, side };
    };
    const owner = slots("owner");
    const developer = slots("developer");
    expect(owner.rootType).toBe(developer.rootType);
    expect(owner.bodyType).toBe(developer.bodyType);
    for (const key of ["top", "chat"] as const) {
      expect(isValidElement(owner[key]), key).toBe(true);
      expect(owner[key].type, key).toBe(developer[key].type);
      expect(owner[key].key, key).toBe(developer[key].key);
      expect(owner[key].props, key).toEqual(developer[key].props);
    }
    expect(owner.top.key).toBe("lane-1");
    // the side is the one slot that changes: nothing in the owner's view, the handle and the pane in the developer's
    expect(owner.side).toBe(false);
    expect(isValidElement(developer.side)).toBe(true);
  });
  it("draws the owner's preview beside the chat only in the owner's view, keeping top and chat in their same slots", () => {
    const withOwner = renderToStaticMarkup(
      <LaneSplitView view="owner" paneOff={false} top={part("top", "lane-1")} chat={part("chat")} edge={part("edge")} pane={part("pane")} ownerPreview={part("owner")} />,
    );
    expect(parts(withOwner)).toEqual(["top", "chat", "owner"]);
    expect(withOwner).not.toContain('data-part="edge"');
    expect(withOwner).not.toContain('data-part="pane"');

    // Developer view ignores ownerPreview and draws its own edge and pane.
    const devWithOwner = renderToStaticMarkup(
      <LaneSplitView view="developer" paneOff={false} top={part("top", "lane-1")} chat={part("chat")} edge={part("edge")} pane={part("pane")} ownerPreview={part("owner")} />,
    );
    expect(parts(devWithOwner)).toEqual(["top", "chat", "edge", "pane"]);
    expect(devWithOwner).not.toContain('data-part="owner"');

    // Toggling ownerPreview keeps top and chat at the exact same child positions, type, and key.
    const closedTree = LaneSplitView({ view: "owner", paneOff: false, top: part("top", "lane-1"), chat: part("chat"), edge: part("edge"), pane: part("pane"), ownerPreview: false }) as ReactElement<{ children: ReactNode[] }>;
    const openTree = LaneSplitView({ view: "owner", paneOff: false, top: part("top", "lane-1"), chat: part("chat"), edge: part("edge"), pane: part("pane"), ownerPreview: part("owner") }) as ReactElement<{ children: ReactNode[] }>;
    const [closedTop, closedRest] = closedTree.props.children as [ReactElement, ReactElement<{ children: ReactNode[] }>];
    const [openTop, openRest] = openTree.props.children as [ReactElement, ReactElement<{ children: ReactNode[] }>];
    expect(closedTop.key).toBe(openTop.key);
    expect((closedRest.props.children as ReactElement[])[0].props).toEqual((openRest.props.children as ReactElement[])[0].props);
  });
});

describe("a switch of view changes no ask", () => {
  /** A step whose ask waits: Put up for review, then Ask, as a person presses them. */
  async function waiting() {
    const h = shell();
    const flow = new ReviewFlow(h, WT);
    flow.title = "PromptPay QR";
    pressStep(flow, "review");
    await settle();
    await flow.ask();
    expect((await reviewAskRecord(ASK.id))?.status).toBe("pending");
    return { h, flow };
  }

  it("leaves the ask waiting in approval-core through every switch, and settles and withdraws nothing", async () => {
    const { h, flow } = await waiting();
    for (const view of ["owner", "developer", "developer", "owner"] as const) {
      setCodeView(view);
      expect(codeView()).toBe(view);
      expect((await reviewAskRecord(ASK.id))?.status, view).toBe("pending");
      expect(flow.get(), view).toMatchObject({ at: "ask", ask: ASK });
    }
    await settle();
    expect(h.reviewWithdraw).not.toHaveBeenCalled();
    expect(h.reviewSettle).not.toHaveBeenCalled();
    // it is still the one ask, opened once, to be answered once as the owner's
    expect(h.reviewAsk).toHaveBeenCalledTimes(1);
    await flow.answer(true);
    expect(h.reviewSettle.mock.calls).toEqual([[ASK.id, true]]);
    expect((await reviewAskRecord(ASK.id))?.status).toBe("decided");
  });

  it("is taken back only when the lane goes, which is what the step's unmount does, as it did before there were two views", async () => {
    const { h, flow } = await waiting();
    setCodeView("owner");
    setCodeView("developer");
    expect(h.reviewWithdraw).not.toHaveBeenCalled();
    // leaving the lane: the step unmounts, and its flow drops the ask it holds
    flow.drop();
    await settle();
    expect(h.reviewWithdraw).toHaveBeenCalledWith(ASK.id);
    expect((await reviewAskRecord(ASK.id))?.status).not.toBe("pending");
    expect(h.reviewSettle).not.toHaveBeenCalled();
  });
});

// The owner has no pane, so a running preview's state and its Stop are one line in the header (item 251b, CodeRabbit's finding).
describe("the owner's preview line", () => {
  it("says nothing when there is no preview, and nothing for a preview that is not live", async () => {
    const { OwnerPreviewView, ownerPreviewState } = await import("./ownerLane");
    expect(renderToStaticMarkup(<OwnerPreviewView state={ownerPreviewState("idle")} onStop={() => {}} />)).toBe("");
    for (const p of ["stopping", "stopped", "ended", "failed"] as const) expect(ownerPreviewState(p)).toBeNull();
  });

  it("says Preview starting, with Stop, while it starts (a quiet start is still starting)", async () => {
    const { OwnerPreviewView, ownerPreviewState } = await import("./ownerLane");
    expect(ownerPreviewState("quiet")).toBe("starting");
    const html = renderToStaticMarkup(<OwnerPreviewView state={ownerPreviewState("starting")} onStop={() => {}} />);
    expect(html).toContain("Preview starting");
    expect(html).toContain('data-testid="owner-preview-stop"');
  });

  it("says Preview running, with Stop, while it runs", async () => {
    const { OwnerPreviewView, ownerPreviewState } = await import("./ownerLane");
    const html = renderToStaticMarkup(<OwnerPreviewView state={ownerPreviewState("running")} onStop={() => {}} />);
    expect(html).toContain("Preview running");
    expect(html).toContain('data-state="running"');
  });
});
