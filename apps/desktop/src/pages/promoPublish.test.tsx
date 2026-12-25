// @vitest-environment jsdom
// UX B03 (#1154): Accept promotional copy without publishing it.
// Verifies private acceptance triggers zero public dispatches and zero publish approvals; publication opens a separate
// owner-only `public_post` review (`mayDecide("owner", "public_post")`, helpers refused) using `#1152` `TwoStepConfirm`;
// draft edits invalidate open publish reviews (`seenRevision` -> `changed`); cancel/decline keeps draft intact; lost
// access keeps permitted draft readable; uncertain publish reconciles on the same opId with zero re-dispatch.
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { MadeItem } from "../runtime/made";
import { MockHost } from "../runtime/mock/host";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";
import { MadeView, type MadeViewProps } from "./MadeList";
import { PromoPublishReview } from "./PromoPublishReview";
import {
  acceptPrivateDraft,
  clearPromoCacheForTests,
  createInitialPromoState,
  decidePublishReview,
  markPublishUncertain,
  openPublishReview,
  promoAuthorityOf,
  reconcilePublishOutcome,
  revisePrivateDraft,
  type PromoDraftState,
} from "./promoPublish";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const POST_ITEM: MadeItem = {
  id: "teaser-post:draft",
  kind: "post",
  title: "Spring launch teaser post",
  who: "pim",
  at: 1_700_000_000,
  status: "draft",
  body: { format: "text", text: "The spring portfolio is almost here. Join the list to see it first." },
  chat: { bot: "pim", job: "teaser-post" },
};

let hostEl: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(ui: ReactElement): HTMLDivElement {
  if (!hostEl) {
    hostEl = document.createElement("div");
    document.body.appendChild(hostEl);
    root = createRoot(hostEl);
  }
  act(() => {
    root!.render(ui);
  });
  return hostEl;
}

const byTestId = (el: HTMLElement, id: string): HTMLElement | null => el.querySelector(`[data-testid="${id}"]`);
const click = (el: HTMLElement | null) => {
  expect(el).toBeTruthy();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};
const setFieldValue = (el: HTMLTextAreaElement | HTMLSelectElement | null, value: string) => {
  expect(el).toBeTruthy();
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  act(() => {
    setter?.call(el, value);
    el!.dispatchEvent(new Event("input", { bubbles: true }));
    el!.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

beforeEach(() => {
  setLang("en");
  clearPromoCacheForTests();
});

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  hostEl?.remove();
  hostEl = null;
  vi.restoreAllMocks();
});

describe("promoPublish state machine and approval-core invariants (#1154)", () => {
  it("accepting a private promotional draft triggers zero public dispatch and creates no publish approval", () => {
    const initial = createInitialPromoState("shop-1", POST_ITEM);
    const out = acceptPrivateDraft(initial, { authorized: true, now: 1_000 });
    expect(out.ok).toBe(true);
    expect(out.ok && out.dispatchTriggered).toBe(false);
    expect(out.state.acceptedPrivately).toBe(true);
    expect(out.state.acceptedRevision).toBe(1);
    expect(out.state.dispatchCount).toBe(0);
    expect(out.state.review).toBeNull();
    expect(out.state.standingGrant).toBe(false);
  });

  it("refuses helpers via mayDecide('helper', 'public_post') on open, approve, and decline", () => {
    const initial = createInitialPromoState("shop-1", POST_ITEM);
    const openHelper = openPublishReview(initial, { role: "helper", authorized: true, now: 1_000 });
    expect(openHelper.ok).toBe(false);
    expect(!openHelper.ok && openHelper.reason).toBe("not_permitted");
    expect(openHelper.state.dispatchCount).toBe(0);
    expect(openHelper.state.review).toBeNull();

    const openOwner = openPublishReview(initial, { role: "owner", authorized: true, now: 1_000 });
    expect(openOwner.ok).toBe(true);
    const rev = openOwner.state.review!;

    for (const approve of [true, false]) {
      const decHelper = decidePublishReview(openOwner.state, {
        role: "helper",
        authorized: true,
        approve,
        seenRevision: rev.revision,
        seenDraftRevision: rev.draftRevision,
        seenText: rev.text,
        seenImageVersion: rev.imageVersion,
        decidedBy: "helper-1",
        now: 1_100,
      });
      expect(decHelper.ok).toBe(false);
      expect(!decHelper.ok && decHelper.reason).toBe("not_permitted");
      expect(decHelper.state.dispatchCount).toBe(0);
    }
  });

  it("revising the draft invalidates an open publish review (seenRevision mismatch -> changed) and allows fresh publish once", () => {
    const initial = createInitialPromoState("shop-1", POST_ITEM);
    const opened = openPublishReview(initial, {
      role: "owner",
      authorized: true,
      channel: "instagram_feed",
      audience: "public_followers",
      now: 2_000,
    });
    expect(opened.ok).toBe(true);
    expect(opened.state.review?.kind).toBe("public_post");
    expect(opened.state.review?.revision).toBe(1);

    // Revising the private draft bumps approval-core revision 1 -> 2 with zero dispatch.
    const revised = revisePrivateDraft(opened.state, {
      authorized: true,
      text: "Updated spring offer: 20% off this weekend!",
      imageVersion: "promo-img-v2",
      now: 2_100,
    });
    expect(revised.ok).toBe(true);
    expect(revised.ok && revised.dispatchTriggered).toBe(false);
    expect(revised.state.dispatchCount).toBe(0);
    expect(revised.state.draftRevision).toBe(2);
    expect(revised.state.review?.revision).toBe(2);
    expect(revised.state.review?.invalidatedFromRev).toBe(1);

    // Stale tab replay with seenRevision 1 fails closed with `changed` and zero dispatches.
    const stale = decidePublishReview(revised.state, {
      role: "owner",
      authorized: true,
      approve: true,
      seenRevision: 1,
      seenDraftRevision: 2,
      seenText: revised.state.text,
      seenImageVersion: revised.state.imageVersion,
      decidedBy: "owner-1",
      now: 2_200,
    });
    expect(stale.ok).toBe(false);
    expect(!stale.ok && stale.reason).toBe("changed");
    expect(!stale.ok && stale.currentRevision).toBe(2);
    expect(stale.state.dispatchCount).toBe(0);

    // Fresh approval on revision 2 executes strictly once with no standing grant.
    const published = decidePublishReview(revised.state, {
      role: "owner",
      authorized: true,
      approve: true,
      seenRevision: 2,
      seenDraftRevision: 2,
      seenText: revised.state.text,
      seenImageVersion: revised.state.imageVersion,
      decidedBy: "owner-1",
      now: 2_300,
    });
    expect(published.ok).toBe(true);
    expect(published.ok && published.dispatchTriggered).toBe(true);
    expect(published.state.dispatchCount).toBe(1);
    expect(published.state.standingGrant).toBe(false);

    // Replaying the same decision fails closed with already_decided and dispatchCount stays 1.
    const replay = decidePublishReview(published.state, {
      role: "owner",
      authorized: true,
      approve: true,
      seenRevision: 2,
      seenDraftRevision: 2,
      seenText: published.state.text,
      seenImageVersion: published.state.imageVersion,
      decidedBy: "owner-1",
      now: 2_400,
    });
    expect(replay.ok).toBe(false);
    expect(!replay.ok && replay.reason).toBe("already_decided");
    expect(replay.state.dispatchCount).toBe(1);
  });

  it("declining keeps private draft intact with zero dispatch, and uncertain publish reconciles on the same opId", () => {
    const initial = createInitialPromoState("shop-1", POST_ITEM);
    const opened = openPublishReview(initial, { role: "owner", authorized: true, now: 3_000 });
    const rev = opened.state.review!;
    const declined = decidePublishReview(opened.state, {
      role: "owner",
      authorized: true,
      approve: false,
      seenRevision: rev.revision,
      seenDraftRevision: rev.draftRevision,
      seenText: rev.text,
      seenImageVersion: rev.imageVersion,
      decidedBy: "owner-1",
      now: 3_100,
    });
    expect(declined.ok).toBe(true);
    expect(declined.state.dispatchCount).toBe(0);
    expect(declined.state.text).toBe(POST_ITEM.body && POST_ITEM.body.format !== "rows" ? POST_ITEM.body.text : "");
    expect(declined.state.review?.phase).toBe("declined");

    // Uncertain outcome binds to the exact same opId and reconciles without re-dispatching.
    const opened2 = openPublishReview(declined.state, { role: "owner", authorized: true, now: 3_200 });
    const uncertain = markPublishUncertain(opened2.state, { opId: "pubop-same-1" });
    expect(uncertain.ok).toBe(true);
    expect(uncertain.state.review?.phase).toBe("uncertain");
    expect(uncertain.state.review?.opId).toBe("pubop-same-1");

    const reconciled = reconcilePublishOutcome(uncertain.state, {
      opId: "pubop-same-1",
      status: "published_simulated",
      publishedAt: 3_250,
      dispatchCount: 1,
      standingGrant: false,
    });
    expect(reconciled.ok).toBe(true);
    expect(reconciled.ok && reconciled.dispatchTriggered).toBe(false);
    expect(reconciled.state.review?.phase).toBe("published");
    expect(reconciled.state.dispatchCount).toBe(1);
    expect(reconciled.state.standingGrant).toBe(false);
  });
});

describe("PromoPublishReview accessible UI and canvas heading guardrail (#1154)", () => {
  it("separates private acceptance from two-step public_post confirmation and disarms on draft edit", () => {
    let state: PromoDraftState = createInitialPromoState("shop-1", POST_ITEM);
    const renderPanel = () =>
      mount(
        <PromoPublishReview
          state={state}
          role="owner"
          authorized={true}
          onAcceptPrivate={() => {
            state = acceptPrivateDraft(state, { authorized: true, now: 5_000 }).state;
          }}
          onReviseDraft={(text, imageVersion) => {
            state = revisePrivateDraft(state, { authorized: true, text, imageVersion, now: 5_100 }).state;
          }}
          onOpenPublish={(channel, audience) => {
            state = openPublishReview(state, { role: "owner", authorized: true, channel, audience, now: 5_200 }).state;
          }}
          onConfirmPublish={(seen) => {
            state = decidePublishReview(state, {
              role: "owner",
              authorized: true,
              approve: true,
              ...seen,
              decidedBy: "owner",
              now: 5_300,
            }).state;
          }}
          onDeclinePublish={(seen) => {
            state = decidePublishReview(state, {
              role: "owner",
              authorized: true,
              approve: false,
              ...seen,
              decidedBy: "owner",
              now: 5_400,
            }).state;
          }}
        />,
      );

    let el = renderPanel();
    // 1. Accepting privately produces 0 dispatches and does not open publish review.
    click(byTestId(el, "promo-accept-private"));
    el = renderPanel();
    expect(state.dispatchCount).toBe(0);
    expect(byTestId(el, "promo-publish-review")).toBeNull();
    expect(byTestId(el, "promo-status-tag")?.textContent).toContain("Accepted privately");

    // 2. Opening separate public_post review shows audience, channel, image version, and exact text.
    click(byTestId(el, "promo-open-publish"));
    el = renderPanel();
    expect(byTestId(el, "promo-publish-review")?.getAttribute("data-kind")).toBe("public_post");
    expect(byTestId(el, "promo-review-channel")?.textContent).toBe("Instagram Feed");
    expect(byTestId(el, "promo-review-audience")?.textContent).toBe("Public page followers");
    expect(byTestId(el, "promo-review-image")?.textContent).toBe("Image v1");
    expect(byTestId(el, "promo-review-text")?.textContent).toContain("The spring portfolio is almost here.");

    // 3. Arm Step 1 of TwoStepConfirm, then edit the private draft: Step 1 must synchronously disarm.
    click(byTestId(el, "promo-confirm-step1"));
    expect(byTestId(el, "promo-confirm-step2")).toBeTruthy();

    click(byTestId(el, "promo-edit-toggle"));
    setFieldValue(byTestId(el, "promo-edit-text") as HTMLTextAreaElement, "Revised copy for Saturday launch!");
    setFieldValue(byTestId(el, "promo-edit-image") as HTMLSelectElement, "promo-img-v2");
    click(byTestId(el, "promo-edit-save"));
    el = renderPanel();

    // Step 2 disarmed, invalidation alert shown, dispatchCount still 0.
    expect(byTestId(el, "promo-confirm-step2")).toBeNull();
    expect(byTestId(el, "promo-review-invalidated")).toBeTruthy();
    expect(byTestId(el, "promo-review-image")?.textContent).toBe("Image v2");
    expect(state.dispatchCount).toBe(0);

    // 4. Complete accessible 2-step confirmation on the revised version: publishes once.
    click(byTestId(el, "promo-confirm-step1"));
    click(byTestId(el, "promo-confirm-step2"));
    el = renderPanel();
    expect(state.dispatchCount).toBe(1);
    expect(byTestId(el, "promo-status-tag")?.textContent).toContain("Published (simulated)");
  });

  it("keeps permitted draft readable when access is lost or role is helper, and adds zero headings inside made-canvas", () => {
    const state = createInitialPromoState("shop-1", POST_ITEM);
    const props: MadeViewProps = {
      state: { kind: "ready", shop: "shop-1", items: [POST_ITEM], next: null, missing: [], older: false, more: "idle", capped: false },
      chip: "all",
      who: null,
      team: [],
      open: POST_ITEM.id,
      nowMs: 1_700_000_100_000,
      copied: false,
      note: null,
      canShare: true,
      nameOf: (b) => b,
      onChip: () => {},
      onWho: () => {},
      onShowAll: () => {},
      onOpen: () => {},
      onRetry: () => {},
      onMore: () => {},
      onChat: () => {},
      onCopy: () => {},
      onShare: () => {},
      onAsk: () => {},
      promo: {
        role: "helper",
        authorized: false,
        stateFor: () => state,
        onAcceptPrivate: () => {},
        onReviseDraft: () => {},
        onOpenPublish: () => {},
        onConfirmPublish: () => {},
        onDeclinePublish: () => {},
      },
    };
    const el = mount(<MadeView {...props} />);
    const canvas = byTestId(el, "made-canvas")!;
    // Guardrail: made-canvas must contain strictly 1 heading (e2e/made-menu.spec.ts:93).
    expect(canvas.querySelectorAll("h1, h2, h3, h4, h5, h6")).toHaveLength(1);
    // Permitted draft body remains readable while publish is unavailable.
    expect(canvas.textContent).toContain("The spring portfolio is almost here.");
    expect(byTestId(el, "promo-access-lost")).toBeTruthy();
    expect(byTestId(el, "promo-open-publish")).toBeNull();
  });

  it("fails closed for removed helpers, unlinked owners, and active helpers without elevating to owner (defect #1)", () => {
    // Removed helper or unlinked owner present in `left` (absent from `list`) MUST fail closed, never elevate to owner.
    const unlinked = promoAuthorityOf(
      { loaded: true, current: "shop-1", list: [], left: [{ id: "shop-1" }] },
      "shop-1",
      false,
    );
    expect(unlinked).toEqual({ liveShopId: "shop-1", role: "helper", authorized: false });

    const missingFromList = promoAuthorityOf(
      { loaded: true, current: "shop-gone", list: [{ id: "shop-other", role: "owner" }], left: [] },
      "shop-gone",
      false,
    );
    expect(missingFromList).toEqual({ liveShopId: "shop-gone", role: "helper", authorized: false });

    // Active helper sees read-only private draft: Accept, Edit, and Publish controls are disabled/hidden (no access_lost trap).
    const activeHelper = promoAuthorityOf(
      { loaded: true, current: "shop-2", list: [{ id: "shop-2", role: "helper" }], left: [] },
      "shop-2",
      false,
    );
    expect(activeHelper).toEqual({ liveShopId: "shop-2", role: "helper", authorized: true });

    const state = createInitialPromoState("shop-2", POST_ITEM);
    const el = mount(
      <PromoPublishReview
        state={state}
        role={activeHelper.role}
        authorized={activeHelper.authorized}
        onAcceptPrivate={() => {}}
        onReviseDraft={() => {}}
        onOpenPublish={() => {}}
        onConfirmPublish={() => {}}
        onDeclinePublish={() => {}}
      />,
    );
    expect(byTestId(el, "promo-owner-only")).toBeTruthy();
    expect((byTestId(el, "promo-accept-private") as HTMLButtonElement).disabled).toBe(true);
    expect((byTestId(el, "promo-edit-toggle") as HTMLButtonElement).disabled).toBe(true);
    expect(byTestId(el, "promo-open-publish")).toBeNull();
  });

  it("resets unsaved edit state when switching between two promotional posts in MadeView (defect #2)", () => {
    const postB: MadeItem = {
      ...POST_ITEM,
      id: "second-post:draft",
      title: "Second promo post",
      body: { format: "text", text: "Second post original body." },
    };
    const states: Record<string, PromoDraftState> = {
      [POST_ITEM.id]: createInitialPromoState("shop-1", POST_ITEM),
      [postB.id]: createInitialPromoState("shop-1", postB),
    };
    const saved: { id: string; text: string }[] = [];
    const renderFor = (openId: string) =>
      mount(
        <MadeView
          state={{ kind: "ready", shop: "shop-1", items: [POST_ITEM, postB], next: null, missing: [], older: false, more: "idle", capped: false }}
          chip="all"
          who={null}
          team={[]}
          open={openId}
          nowMs={1_700_000_100_000}
          copied={false}
          note={null}
          canShare={true}
          nameOf={(b) => b}
          onChip={() => {}}
          onWho={() => {}}
          onShowAll={() => {}}
          onOpen={() => {}}
          onRetry={() => {}}
          onMore={() => {}}
          onChat={() => {}}
          onCopy={() => {}}
          onShare={() => {}}
          onAsk={() => {}}
          promo={{
            role: "owner",
            authorized: true,
            stateFor: (item) => states[item.id] ?? null,
            onAcceptPrivate: () => {},
            onReviseDraft: (item, text) => saved.push({ id: item.id, text }),
            onOpenPublish: () => {},
            onConfirmPublish: () => {},
            onDeclinePublish: () => {},
          }}
        />,
      );

    // Open Post A, start editing, type unsaved text, then switch to Post B without saving.
    let el = renderFor(POST_ITEM.id);
    click(byTestId(el, "promo-edit-toggle"));
    setFieldValue(byTestId(el, "promo-edit-text") as HTMLTextAreaElement, "Unsaved Post A edit");
    expect(byTestId(el, "promo-edit-form")).toBeTruthy();

    el = renderFor(postB.id);
    // Switching to Post B must unmount Post A's edit form so Post A's text can never overwrite Post B.
    expect(byTestId(el, "promo-edit-form")).toBeNull();
    click(byTestId(el, "promo-edit-toggle"));
    expect((byTestId(el, "promo-edit-text") as HTMLTextAreaElement).value).toBe("Second post original body.");
    expect(saved).toEqual([]);
  });
});

describe("MockHost made.draftAccept and made.publish* ops (#1154)", () => {
  it("enforces owner-only public_post, revision invalidation with clean localized errors, and idempotent opId execution in Practice runtime", () => {
    const host = new MockHost();
    const accepted = host.handle("made.draftAccept", {
      shop: OWN_SHOP,
      id: "teaser-post:draft",
      text: "Mock promo v1",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    }) as { dispatchCount: number };
    expect(accepted.dispatchCount).toBe(0);

    // Helper workspace cannot open publish review.
    expect(() =>
      host.handle("made.publishOpen", {
        shop: HELPED_SHOP,
        id: "teaser-post:draft",
        text: "Mock promo v1",
        channel: "facebook_page",
        audience: "public_followers",
        imageVersion: "promo-img-v1",
        draftRevision: 1,
      }),
    ).toThrow();

    const opened = host.handle("made.publishOpen", {
      shop: OWN_SHOP,
      id: "teaser-post:draft",
      text: "Mock promo v1",
      channel: "facebook_page",
      audience: "public_followers",
      imageVersion: "promo-img-v1",
      draftRevision: 1,
    }) as { id: string; kind: string; revision: number };
    expect(opened.kind).toBe("public_post");
    expect(opened.revision).toBe(1);

    // Revising draft invalidates rev 1.
    const revised = host.handle("made.draftAccept", {
      shop: OWN_SHOP,
      id: "teaser-post:draft",
      text: "Mock promo v2",
      imageVersion: "promo-img-v2",
      draftRevision: 2,
    }) as { revisedApproval?: { id: string; revision: number } };
    expect(revised.revisedApproval).toEqual({ id: opened.id, revision: 2 });

    let staleErr: Error | null = null;
    try {
      host.handle("made.publishDecision", { shop: OWN_SHOP, approval: opened.id, seenRevision: 1, approve: true });
    } catch (e) {
      staleErr = e as Error;
    }
    expect(staleErr).toBeTruthy();
    // Regression check (defect #3): error text must never leak literal `{prev}` placeholder.
    expect(staleErr!.message).not.toContain("{prev}");

    const decided = host.handle("made.publishDecision", {
      shop: OWN_SHOP,
      approval: opened.id,
      seenRevision: 2,
      approve: true,
    }) as { opId?: string };
    expect(decided.opId).toBeTruthy();

    const exec1 = host.handle("made.publishExecute", {
      shop: OWN_SHOP,
      id: "teaser-post:draft",
      approval: opened.id,
      seenRevision: 2,
      opId: decided.opId!,
    }) as { dispatchCount: number; standingGrant: boolean; again: boolean };
    expect(exec1.dispatchCount).toBe(1);
    expect(exec1.standingGrant).toBe(false);
    expect(exec1.again).toBe(false);

    const exec2 = host.handle("made.publishExecute", {
      shop: OWN_SHOP,
      id: "teaser-post:draft",
      approval: opened.id,
      seenRevision: 2,
      opId: decided.opId!,
    }) as { dispatchCount: number; again: boolean };
    expect(exec2.again).toBe(true);
    expect(exec2.dispatchCount).toBe(1);

    const status = host.handle("made.publishStatus", { shop: OWN_SHOP, opId: decided.opId! }) as {
      status: string;
      dispatchCount: number;
    };
    expect(status.status).toBe("published_simulated");
    expect(status.dispatchCount).toBe(1);
  });
});
