// Workspace-scoped, removable reply destination chips carried into the composer (UX U03, #1131).
// Covers: setting and clearing destinations, restoring previous destination (stack + superseded ReplyChip even past
// REPLY_DEST_DEPTH_MAX), targeted consumeReplyDestination by id during async sends, workspace isolation including
// away sign-out (shops.current === null), deliberate sign-out clearing (item 377), surrogate-safe excerpt truncation,
// and leaving plain sends untrimmed when no excerpt is active.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetDraftShop, setDraftShop, shopOf } from "../../app/draftScope";
import { clearHalfDone } from "../../app/signOutClear";
import {
  clearReplyDestination,
  consumeReplyDestination,
  forgetReplyDestinations,
  getReplyDestination,
  REPLY_DEST_DEPTH_MAX,
  REPLY_EXCERPT_MAX,
  setReplyDestination,
  truncateSurrogateSafe,
  withReplyDestination,
} from "./replyDestination";

const hasLoneSurrogate = (s: string): boolean => {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i += 1;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
};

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

    const pop1 = clearReplyDestination("fold:buddy:t1");
    expect(pop1?.cleared.id).toBe(second?.id);
    expect(pop1?.restored?.id).toBe(first?.id);
    expect(getReplyDestination("fold:buddy:t1")?.excerpt).toBe("Deposit is 30% upfront.");

    const pop2 = clearReplyDestination("fold:buddy:t1");
    expect(pop2?.cleared.previousReply).toEqual(priorChip);
    expect(pop2?.restored).toBeNull();
    expect(getReplyDestination("fold:buddy:t1")).toBeNull();
  });

  it("caps previous-destination depth at REPLY_DEST_DEPTH_MAX (limit + 1) while preserving previousReply on the tail", () => {
    setDraftShop("shop-a");
    const priorChip = { session_id: "slack-tail", source: "slack", place: "#support", kind: "thread" as const };
    setReplyDestination("buddy", {
      destination: "Chat 1",
      targetChat: "buddy",
      excerpt: "Match 1",
      previousReply: priorChip,
    });
    for (let i = 2; i <= REPLY_DEST_DEPTH_MAX + 2; i += 1) {
      setReplyDestination("buddy", {
        destination: `Chat ${i}`,
        targetChat: "buddy",
        excerpt: `Match ${i}`,
      });
    }

    let cleared = 0;
    let lastCleared = null;
    while (true) {
      const res = clearReplyDestination("buddy");
      if (!res) break;
      cleared += 1;
      lastCleared = res.cleared;
    }
    expect(cleared).toBe(REPLY_DEST_DEPTH_MAX);
    expect(lastCleared?.previousReply).toEqual(priorChip);
  });

  it("truncates long excerpts safely without splitting surrogate pairs (96-char and 120-char boundaries)", () => {
    // 94 ASCII chars + 2-unit emoji (😀) straddles index 95 (cut = 96 - 1 = 95 lands right on the high surrogate).
    const straddle96 = `${"a".repeat(94)}😀tail`;
    const cut96 = truncateSurrogateSafe(straddle96, 96);
    expect(cut96.length).toBeLessThanOrEqual(96);
    expect(hasLoneSurrogate(cut96)).toBe(false);
    expect(cut96).toBe(`${"a".repeat(94)}…`);

    // Same at REPLY_EXCERPT_MAX (120): 118 ASCII chars + emoji straddles index 119.
    const straddle120 = `${"b".repeat(118)}😀tail`;
    const dest = setReplyDestination("buddy", {
      destination: "Manut",
      targetChat: "buddy",
      excerpt: straddle120,
    });
    expect(dest?.excerpt?.length).toBeLessThanOrEqual(REPLY_EXCERPT_MAX);
    expect(hasLoneSurrogate(dest?.excerpt ?? "")).toBe(false);
    expect(dest?.excerpt).toBe(`${"b".repeat(118)}…`);
  });

  it("isolates destinations by workspace and stays in the active workspace when shops.current becomes null", () => {
    setDraftShop("shop-a");
    setReplyDestination("buddy", {
      destination: "Manut",
      targetChat: "buddy",
      excerpt: "Workspace A confidential policy",
    });

    setDraftShop("shop-b");
    expect(getReplyDestination("buddy")).toBeNull();
    expect(getReplyDestination("fold:buddy:other")).toBeNull();

    // Simulate signed-out-while-away: runtime reports shops.current === null, which leaves draftShop at shop-b.
    setDraftShop(null);
    expect(shopOf()).toBe("shop-b");
    setReplyDestination(
      "buddy",
      { destination: "Manut", targetChat: "buddy", excerpt: "Workspace B away note" },
      shopOf(),
    );
    expect(getReplyDestination("buddy", "shop-b")?.excerpt).toBe("Workspace B away note");
    expect(getReplyDestination("buddy", "shop-a")?.excerpt).toBe("Workspace A confidential policy");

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

  it("consumes only the captured destination id so newer or restored destinations survive in-flight async sends", () => {
    setDraftShop("shop-a");
    const first = setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "One" })!;
    const second = setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "Two" })!;

    // Scenario A: send started with `first`, then user picked `second` while send was in flight.
    consumeReplyDestination("buddy", "shop-a", first.id);
    expect(getReplyDestination("buddy", "shop-a")?.id).toBe(second.id);
    expect(getReplyDestination("buddy", "shop-a")?.previous).toBeNull();

    // Scenario B: user picks `third`, starts send with `third`, then removes `third` (restoring `second`) before send settles.
    const third = setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "Three" })!;
    clearReplyDestination("buddy", "shop-a");
    expect(getReplyDestination("buddy", "shop-a")?.id).toBe(second.id);
    consumeReplyDestination("buddy", "shop-a", third.id);
    expect(getReplyDestination("buddy", "shop-a")?.id).toBe(second.id);

    // Scenario C: normal send settles when captured id is still head.
    consumeReplyDestination("buddy", "shop-a", second.id);
    expect(getReplyDestination("buddy", "shop-a")).toBeNull();
  });

  it("clears all workspaces on deliberate sign-out (item 377)", () => {
    setDraftShop("shop-a");
    setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "A" }, "shop-a");
    setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "B" }, "shop-b");
    clearHalfDone({ dispatch: () => {} });
    expect(getReplyDestination("buddy", "shop-a")).toBeNull();
    expect(getReplyDestination("buddy", "shop-b")).toBeNull();
  });

  it("prepends the quoted excerpt on explicit send and leaves plain sends untrimmed when no excerpt is active", () => {
    const dest = setReplyDestination("fold:buddy:t1", {
      destination: "Order Policy",
      targetChat: "fold:buddy:t1",
      excerpt: "Deposit is 30% upfront.",
    });
    expect(withReplyDestination("Confirmed, we can keep 30%.", dest)).toBe(
      "> Deposit is 30% upfront.\n\nConfirmed, we can keep 30%.",
    );
    expect(withReplyDestination("  Plain reply with spacing  ", null)).toBe("  Plain reply with spacing  ");
  });
});
