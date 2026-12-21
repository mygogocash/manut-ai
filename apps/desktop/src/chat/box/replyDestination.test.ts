// Workspace-scoped, removable reply destination chips carried into the composer (UX U03, #1131).
// Covers: setting and clearing destinations, restoring previous destination (stack + superseded ReplyChip),
// bounded stack depth (limit + 1), workspace isolation (item 361), deliberate sign-out clearing (item 377),
// never mutating drafts across threads or workspaces, and quoted outgoing formatting.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetDraftShop, setDraftShop } from "../../app/draftScope";
import { clearHalfDone } from "../../app/signOutClear";
import {
  clearReplyDestination,
  consumeReplyDestination,
  forgetReplyDestinations,
  getReplyDestination,
  REPLY_DEST_DEPTH_MAX,
  REPLY_EXCERPT_MAX,
  setReplyDestination,
  withReplyDestination,
} from "./replyDestination";

beforeEach(() => {
  resetDraftShop();
  forgetReplyDestinations();
});

afterEach(() => {
  resetDraftShop();
  forgetReplyDestinations();
});

describe("replyDestination", () => {
  it("sets a removable destination chip and restores the previous destination on clear", () => {
    setDraftShop("shop-a");
    const priorChip = { session_id: "slack-1", source: "slack", place: "#orders", kind: "thread" as const };

    const first = setReplyDestination("fold:buddy:t1", {
      destination: "Order Policy",
      targetChat: "fold:buddy:t1",
      excerpt: "Deposit is 30% upfront.",
      rowId: "m12",
      previousReply: priorChip,
    });
    expect(first).toMatchObject({
      kind: "match",
      destination: "Order Policy",
      targetChat: "fold:buddy:t1",
      excerpt: "Deposit is 30% upfront.",
      rowId: "m12",
      shop: "shop-a",
      previousReply: priorChip,
    });

    const second = setReplyDestination("fold:buddy:t1", {
      destination: "Order Policy",
      targetChat: "fold:buddy:t1",
      excerpt: "Refund window is 14 days.",
      rowId: "m4",
    });
    expect(getReplyDestination("fold:buddy:t1")?.id).toBe(second?.id);

    // Clearing the newest choice restores the prior Find destination cleanly.
    const pop1 = clearReplyDestination("fold:buddy:t1");
    expect(pop1?.cleared.id).toBe(second?.id);
    expect(pop1?.restored?.id).toBe(first?.id);
    expect(getReplyDestination("fold:buddy:t1")?.excerpt).toBe("Deposit is 30% upfront.");

    // Clearing the remaining choice returns the superseded ReplyChip and restores default destination (null).
    const pop2 = clearReplyDestination("fold:buddy:t1");
    expect(pop2?.cleared.previousReply).toEqual(priorChip);
    expect(pop2?.restored).toBeNull();
    expect(getReplyDestination("fold:buddy:t1")).toBeNull();
  });

  it("caps previous-destination depth at REPLY_DEST_DEPTH_MAX (limit + 1)", () => {
    setDraftShop("shop-a");
    for (let i = 1; i <= REPLY_DEST_DEPTH_MAX + 2; i += 1) {
      setReplyDestination("buddy", {
        destination: `Chat ${i}`,
        targetChat: "buddy",
        excerpt: `Match ${i}`,
      });
    }
    let cleared = 0;
    while (clearReplyDestination("buddy")) cleared += 1;
    expect(cleared).toBe(REPLY_DEST_DEPTH_MAX);
  });

  it("truncates long excerpts to REPLY_EXCERPT_MAX and collapses whitespace", () => {
    const long = `  ${"word ".repeat(50)}  `;
    const dest = setReplyDestination("buddy", {
      destination: "Manut",
      targetChat: "buddy",
      excerpt: long,
    });
    expect(dest?.excerpt?.length).toBeLessThanOrEqual(REPLY_EXCERPT_MAX);
    expect(dest?.excerpt?.endsWith("…")).toBe(true);
    expect(dest?.excerpt).not.toMatch(/\s{2,}/);
  });

  it("isolates destinations by workspace and chat key (item 361 / CodeRabbit rule 5)", () => {
    setDraftShop("shop-a");
    setReplyDestination("buddy", {
      destination: "Manut",
      targetChat: "buddy",
      excerpt: "Workspace A confidential policy",
    });

    // Switching to Workspace B shows nothing from Workspace A.
    setDraftShop("shop-b");
    expect(getReplyDestination("buddy")).toBeNull();
    expect(getReplyDestination("fold:buddy:other")).toBeNull();

    setReplyDestination("buddy", {
      destination: "Manut",
      targetChat: "buddy",
      excerpt: "Workspace B note",
    });

    // Clearing Workspace B leaves Workspace A untouched.
    clearReplyDestination("buddy", "shop-b");
    expect(getReplyDestination("buddy", "shop-b")).toBeNull();
    expect(getReplyDestination("buddy", "shop-a")?.excerpt).toBe("Workspace A confidential policy");
  });

  it("adopts an unfiled destination into the first workspace learned", () => {
    setReplyDestination("buddy", {
      destination: "Manut",
      targetChat: "buddy",
      excerpt: "Early match",
    });
    setDraftShop("shop-a");
    expect(getReplyDestination("buddy", "shop-a")?.excerpt).toBe("Early match");
    setDraftShop("shop-b");
    expect(getReplyDestination("buddy", "shop-b")).toBeNull();
  });

  it("consumes the entire chain on explicit send and clears all workspaces on deliberate sign-out (item 377)", () => {
    setDraftShop("shop-a");
    setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "One" });
    setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "Two" });
    consumeReplyDestination("buddy");
    expect(getReplyDestination("buddy")).toBeNull();

    // Deliberate sign-out clears across every workspace.
    setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "A" }, "shop-a");
    setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "B" }, "shop-b");
    clearHalfDone({ dispatch: () => {} });
    expect(getReplyDestination("buddy", "shop-a")).toBeNull();
    expect(getReplyDestination("buddy", "shop-b")).toBeNull();
  });

  it("prepends the quoted excerpt only on explicit send formatting", () => {
    const dest = setReplyDestination("fold:buddy:t1", {
      destination: "Order Policy",
      targetChat: "fold:buddy:t1",
      excerpt: "Deposit is 30% upfront.",
    });
    expect(withReplyDestination("Confirmed, we can keep 30%.", dest)).toBe(
      "> Deposit is 30% upfront.\n\nConfirmed, we can keep 30%.",
    );
    expect(withReplyDestination("Plain reply", null)).toBe("Plain reply");
  });
});
