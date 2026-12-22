// Fail-first unit tests for UX E04 (#1118): revision-bound visual and code review notes,
// unsent batch preview, scope/permission refusal, single-batch local send (zero public PR comments),
// and stale/moved anchor reconciliation that never silently jumps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import {
  carry,
  getCarried,
  noteChip,
  parseCarry,
  setCarried,
  setCarryStorage,
  type CarryStorage,
} from "../chat/box/carry";
import { addDesignNote, type DesignPick } from "./designMode";
import {
  applyRevision,
  buildBatchPreview,
  cancelReviewBatch,
  confirmMovedAnchor,
  getReviewNotes,
  MAX_REVIEW_NOTE_CHATS,
  MAX_REVIEW_NOTES_PER_CHAT,
  reconcileNotesForRevision,
  recordReviewNote,
  removeReviewNote,
  resetReviewNotes,
  resolveReviewNote,
  revisionSnapshotFromDiffFiles,
  sendReviewBatch,
  visualAnchorFromPick,
  type RevisionSnapshot,
} from "./reviewNotes";

class Mem implements CarryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const SHOP_A = { shop: "shop-a", account: "claude:one" };
const SHOP_B = { shop: "shop-b", account: "claude:one" };
const ACCT_B = { shop: "shop-a", account: "claude:two" };

const pick = (over: Partial<DesignPick> = {}): DesignPick => ({
  type: "manut.design.select",
  tag: "button",
  text: "Pay now",
  attributes: { id: "pay", class: "btn primary" },
  styles: { color: "rgb(0, 0, 0)" },
  component: "CheckoutButton",
  ...over,
});

describe("revision-bound review notes (UX E04, #1118)", () => {
  beforeEach(() => {
    setCarryStorage(new Mem());
    resetReviewNotes();
  });

  afterEach(() => {
    resetReviewNotes();
  });

  it("persists revision metadata on NoteChip and parses defensively in parseCarry", () => {
    const chip = noteChip("+const total = price * qty;", "Check tax rounding", SHOP_A, "n-rev-1", {
      file: "src/checkout.ts",
      range: { from: 10, to: 10, side: "new" },
    }, {
      anchorRev: "rev-001",
      anchorStatus: "valid",
    })!;
    expect(chip.anchorRev).toBe("rev-001");
    expect(chip.anchorStatus).toBe("valid");

    const parsed = parseCarry(
      JSON.stringify({
        "agent:lane-1": [
          chip,
          {
            kind: "note",
            id: "bad-status",
            quote: "const x = 1;",
            more: 0,
            note: "check",
            scope: SHOP_A,
            anchorRev: "rev-002",
            anchorStatus: "invented-status",
          },
        ],
      }),
    );
    const list = parsed["agent:lane-1"]!;
    expect(list).toHaveLength(2);
    expect(list[0].kind === "note" && list[0].anchorRev).toBe("rev-001");
    expect(list[0].kind === "note" && list[0].anchorStatus).toBe("valid");
    // Unknown anchorStatus is stripped rather than trusted.
    expect(list[1].kind === "note" && list[1].anchorStatus).toBeUndefined();
  });

  it("attaches visual anchor and revision when addDesignNote adds a preview pick", () => {
    const chatKey = "agent:lane-preview";
    expect(addDesignNote(chatKey, pick(), "Make button wider", SHOP_A, undefined, "preview-gen-1")).toBe(true);

    const chips = getCarried(chatKey);
    expect(chips).toHaveLength(1);
    const chip = chips[0];
    if (chip.kind !== "note") throw new Error("expected note chip");
    expect(chip.anchorRev).toBe("preview-gen-1");
    expect(chip.anchorStatus).toBe("valid");
    expect(chip.visualAnchor).toEqual(visualAnchorFromPick(pick()));

    const notes = getReviewNotes(chatKey);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      kind: "visual",
      anchorRev: "preview-gen-1",
      anchorStatus: "valid",
      sent: false,
      resolved: false,
    });
  });

  it("detects shifted lines without silently jumping and keeps the note unresolved until confirmed", () => {
    const chatKey = "agent:lane-shift";
    const chip = noteChip(
      "+const total = price * qty;\n+return formatBaht(total);",
      "Handle zero quantity",
      SHOP_A,
      "note-shift",
      { file: "src/checkout.ts", range: { from: 3, to: 4, side: "new" } },
      { anchorRev: "rev-1", anchorStatus: "valid" },
    )!;
    carry(chatKey, chip);
    recordReviewNote(chatKey, chip, { kind: "code", rev: "rev-1" });

    // Edit inserts 4 lines above, shifting lines 3-4 down to lines 7-8.
    const nextRev: RevisionSnapshot = {
      rev: "rev-2",
      files: [
        {
          path: "src/checkout.ts",
          lines: [
            "import { tax } from './tax';",
            "export function checkout(price: number, qty: number) {",
            "  // new guard",
            "  if (price < 0) return '0';",
            "  // audit",
            "  const base = price;",
            "  const total = price * qty;",
            "  return formatBaht(total);",
            "}",
          ],
        },
      ],
    };

    const reconciled = applyRevision(chatKey, nextRev);
    expect(reconciled).toHaveLength(1);
    const moved = reconciled[0]!;
    expect(moved.anchorStatus).toBe("moved");
    expect(moved.resolved).toBe(false);
    // Original anchor must NOT jump silently.
    expect(moved.at).toEqual({ file: "src/checkout.ts", range: { from: 3, to: 4, side: "new" } });
    // Suggested candidate points to the shifted lines.
    expect(moved.suggestedAt).toEqual({ file: "src/checkout.ts", range: { from: 7, to: 8, side: "new" } });

    // Explicit human confirmation promotes the suggested location and updates anchorRev.
    const confirmed = confirmMovedAnchor(chatKey, "note-shift");
    expect(confirmed).not.toBeNull();
    expect(confirmed!.anchorStatus).toBe("valid");
    expect(confirmed!.anchorRev).toBe("rev-2");
    expect(confirmed!.at).toEqual({ file: "src/checkout.ts", range: { from: 7, to: 8, side: "new" } });
    expect(confirmed!.suggestedAt).toBeUndefined();
  });

  it("marks a note missing and keeps it unresolved when its file disappears or lines are removed", () => {
    const chatKey = "agent:lane-gone";
    const chip = noteChip(
      "+const legacy = true;",
      "Remove legacy flag",
      SHOP_A,
      "note-gone",
      { file: "src/legacy.ts", range: { from: 1, to: 1, side: "new" } },
      { anchorRev: "rev-1", anchorStatus: "valid" },
    )!;
    recordReviewNote(chatKey, chip, { kind: "code", rev: "rev-1" });

    const [missing] = applyRevision(chatKey, {
      rev: "rev-2",
      files: [{ path: "src/legacy.ts", lines: [], deleted: true }],
    });
    expect(missing.anchorStatus).toBe("missing");
    expect(missing.resolved).toBe(false);
    expect(missing.suggestedAt).toBeUndefined();

    // Explicit human resolution marks it resolved.
    const resolved = resolveReviewNote(chatKey, "note-gone");
    expect(resolved?.resolved).toBe(true);
  });

  it("detects moved and missing visual preview anchors without silently jumping", () => {
    const chatKey = "agent:lane-visual";
    addDesignNote(chatKey, pick(), "Increase button contrast", SHOP_A, undefined, "gen-1");
    const [initial] = getReviewNotes(chatKey);

    // Visual button moved to a new id/selector while keeping component and tag.
    const [moved] = reconcileNotesForRevision([initial], {
      rev: "gen-2",
      visuals: [{ tag: "button", component: "CheckoutButton", selector: "#checkout-submit", text: "Confirm payment" }],
    });
    expect(moved.anchorStatus).toBe("moved");
    expect(moved.resolved).toBe(false);
    expect(moved.visualAnchor?.selector).toBe("#pay");
    expect(moved.suggestedVisual?.selector).toBe("#checkout-submit");

    // Visual element disappeared entirely.
    const [missing] = reconcileNotesForRevision([initial], {
      rev: "gen-3",
      visuals: [{ tag: "footer", component: "Footer", selector: "footer", text: "Copyright" }],
    });
    expect(missing.anchorStatus).toBe("missing");
    expect(missing.resolved).toBe(false);
  });

  it("excludes notes whose scope no longer matches after a permission or workspace change", () => {
    const chatKey = "agent:lane-scope";
    const c1 = noteChip("+const a = 1;", "Note A", SHOP_A, "n1", { file: "src/a.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "rev-1" })!;
    const c2 = noteChip("+const b = 2;", "Note B", SHOP_B, "n2", { file: "src/b.ts", range: { from: 2, to: 2, side: "new" } }, { anchorRev: "rev-1" })!;
    const c3 = noteChip("+const c = 3;", "Note C", ACCT_B, "n3", { file: "src/c.ts", range: { from: 3, to: 3, side: "new" } }, { anchorRev: "rev-1" })!;
    recordReviewNote(chatKey, c1, { kind: "code", rev: "rev-1" });
    recordReviewNote(chatKey, c2, { kind: "code", rev: "rev-1" });
    recordReviewNote(chatKey, c3, { kind: "code", rev: "rev-1" });

    const preview = buildBatchPreview(getReviewNotes(chatKey), chatKey, "Lane checkout", SHOP_A, "rev-1");
    expect(preview.included.map((n) => n.id)).toEqual(["n1"]);
    expect(preview.refused).toEqual([
      expect.objectContaining({ reason: "shop", note: expect.objectContaining({ id: "n2" }) }),
      expect.objectContaining({ reason: "account", note: expect.objectContaining({ id: "n3" }) }),
    ]);
    expect(preview.publicPrComment).toBe(false);
  });

  it("sends one deliberate batch once, creates zero public PR comments, and reopens sent notes on next revision", async () => {
    const chatKey = "agent:lane-send";
    const c1 = noteChip("+const a = 1;", "First note", SHOP_A, "s1", { file: "src/a.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "rev-1" })!;
    const c2 = noteChip("+const b = 2;", "Second note", SHOP_A, "s2", { file: "src/b.ts", range: { from: 2, to: 2, side: "new" } }, { anchorRev: "rev-1" })!;
    carry(chatKey, c1);
    carry(chatKey, c2);
    recordReviewNote(chatKey, c1, { kind: "code", rev: "rev-1" });
    recordReviewNote(chatKey, c2, { kind: "code", rev: "rev-1" });

    let finish!: (ok: boolean) => void;
    const deliver = vi.fn((_payload: string) => new Promise<boolean>((resolve) => (finish = resolve)));

    // Two concurrent presses must still produce exactly one batch send.
    const p1 = sendReviewBatch(chatKey, "Lane checkout", SHOP_A, deliver);
    const p2 = sendReviewBatch(chatKey, "Lane checkout", SHOP_A, deliver);
    expect(deliver).toHaveBeenCalledTimes(1);
    const second = await p2;
    expect(second).toEqual({ ok: false, reason: "busy", sentCount: 0, publicPrComment: false });

    finish(true);
    const first = await p1;
    expect(first).toEqual({ ok: true, sentCount: 2, publicPrComment: false });
    expect(deliver.mock.calls[0]![0]).toContain("First note");
    expect(deliver.mock.calls[0]![0]).toContain("Second note");
    expect(deliver.mock.calls[0]![0]).toContain("rev-1");
    // Unsent carry chips were cleared on send.
    expect(getCarried(chatKey)).toHaveLength(0);

    // Sent notes remain tracked session-locally and reopen as stale/missing on the next revision.
    const reopened = applyRevision(chatKey, {
      rev: "rev-2",
      files: [{ path: "src/a.ts", lines: ["// header", "const a = 1;"] }],
    });
    expect(reopened.find((n) => n.id === "s1")?.anchorStatus).toBe("moved");
    expect(reopened.find((n) => n.id === "s2")?.anchorStatus).toBe("missing");
  });

  it("keeps all unsent notes intact on send failure, and removes or cancels cleanly without sending", async () => {
    const chatKey = "agent:lane-cancel";
    const c1 = noteChip("+const a = 1;", "Keep me", SHOP_A, "k1", { file: "src/a.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "rev-1" })!;
    const c2 = noteChip("+const b = 2;", "Remove me", SHOP_A, "k2", { file: "src/b.ts", range: { from: 2, to: 2, side: "new" } }, { anchorRev: "rev-1" })!;
    carry(chatKey, c1);
    carry(chatKey, c2);
    recordReviewNote(chatKey, c1, { kind: "code", rev: "rev-1" });
    recordReviewNote(chatKey, c2, { kind: "code", rev: "rev-1" });

    // Send failure preserves every unsent note and chip.
    const failed = await sendReviewBatch(chatKey, "Lane checkout", SHOP_A, async () => false);
    expect(failed).toEqual({ ok: false, reason: "send_failed", sentCount: 0, publicPrComment: false });
    expect(getReviewNotes(chatKey)).toHaveLength(2);
    expect(getCarried(chatKey)).toHaveLength(2);

    // Remove individual note drops it from both store and carry.
    removeReviewNote(chatKey, "k2");
    expect(getReviewNotes(chatKey).map((n) => n.id)).toEqual(["k1"]);
    expect(getCarried(chatKey).map((c) => c.id)).toEqual(["k1"]);

    // Cancel drops all remaining unsent notes without sending.
    cancelReviewBatch(chatKey);
    expect(getReviewNotes(chatKey)).toHaveLength(0);
    expect(getCarried(chatKey)).toHaveLength(0);
    setCarried(chatKey, []);
  });

  it("builds revision snapshots directly from DiffFile lists for live diff reconciliation", () => {
    const snap = revisionSnapshotFromDiffFiles("rev-diff-2", [
      {
        path: "src/app.ts",
        kind: "update",
        added: 2,
        removed: 0,
        lines: ["@@ -1,2 +1,4 @@", " const a = 1;", "+const guard = true;", "+const b = 2;", " export { a, b };"],
      },
      {
        path: "src/old.ts",
        kind: "delete",
        added: 0,
        removed: 1,
        lines: ["@@ -1,1 +0,0 @@", "-export const gone = 1;"],
      },
    ]);
    expect(snap.rev).toBe("rev-diff-2");
    expect(snap.files?.find((f) => f.path === "src/app.ts")?.lines[2]).toBe("const b = 2;");
    expect(snap.files?.find((f) => f.path === "src/old.ts")?.deleted).toBe(true);
  });

  it("clears private review notes on deliberate sign-out via draftGen subscription", () => {
    const chatKey = "agent:lane-signout";
    const chip = noteChip("+const secretNote = 1;", "Private review note", SHOP_A, "so-1", { file: "src/a.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "rev-1" })!;
    recordReviewNote(chatKey, chip, { kind: "code", rev: "rev-1" });
    expect(getReviewNotes(chatKey)).toHaveLength(1);

    raiseDraftGen();
    announceDraftGen();
    expect(getReviewNotes(chatKey)).toHaveLength(0);
  });

  it("drops post-await mutations and carry cleanup when sign-out occurs mid-flight during sendReviewBatch", async () => {
    const chatKey = "agent:lane-midflight";
    const c1 = noteChip("+const a = 1;", "Before sign-out", SHOP_A, "mf-1", { file: "src/a.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "rev-1" })!;
    carry(chatKey, c1);
    recordReviewNote(chatKey, c1, { kind: "code", rev: "rev-1" });

    let finish!: (ok: boolean) => void;
    const pending = sendReviewBatch(chatKey, "Lane checkout", SHOP_A, () => new Promise<boolean>((resolve) => (finish = resolve)));

    // Deliberate sign-out happens while delivery is in flight, followed by a fresh chip in the new session with the same id.
    raiseDraftGen();
    announceDraftGen();
    const freshChip = noteChip("+const b = 2;", "After sign-out", SHOP_A, "mf-1", { file: "src/b.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "rev-2" })!;
    setCarried(chatKey, [freshChip]);

    finish(true);
    const result = await pending;
    expect(result).toEqual({ ok: false, reason: "send_failed", sentCount: 0, publicPrComment: false });
    // Old session notes stay cleared, and the fresh session's carry chip is untouched.
    expect(getReviewNotes(chatKey)).toHaveLength(0);
    expect(getCarried(chatKey).map((c) => c.id)).toEqual(["mf-1"]);
  });

  it("enforces bounded per-chat and total-chat limits with deterministic oldest eviction", () => {
    const chatKey = "agent:lane-bound";
    for (let i = 0; i < MAX_REVIEW_NOTES_PER_CHAT + 1; i += 1) {
      const chip = noteChip(`+const v = ${i};`, `Note ${i}`, SHOP_A, `n-${i}`, { file: "src/a.ts", range: { from: i + 1, to: i + 1, side: "new" } }, { anchorRev: "rev-1" })!;
      recordReviewNote(chatKey, chip, { kind: "code", rev: "rev-1" });
    }
    const perChat = getReviewNotes(chatKey);
    expect(perChat).toHaveLength(MAX_REVIEW_NOTES_PER_CHAT);
    expect(perChat[0]!.id).toBe("n-1");
    expect(perChat[perChat.length - 1]!.id).toBe(`n-${MAX_REVIEW_NOTES_PER_CHAT}`);

    resetReviewNotes();
    for (let i = 0; i < MAX_REVIEW_NOTE_CHATS + 1; i += 1) {
      const k = `agent:chat-${i}`;
      const chip = noteChip(`+const c = ${i};`, `Chat ${i}`, SHOP_A, `c-${i}`, { file: "src/a.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "rev-1" })!;
      recordReviewNote(k, chip, { kind: "code", rev: "rev-1" });
    }
    expect(getReviewNotes("agent:chat-0")).toHaveLength(0);
    expect(getReviewNotes("agent:chat-1")).toHaveLength(1);
    expect(getReviewNotes(`agent:chat-${MAX_REVIEW_NOTE_CHATS}`)).toHaveLength(1);
  });
});
